import {
    DEFAULT_AID_DC,
    DEGREE_CLASSES,
    DEGREE_LABELS,
    MODULE_ID,
    TEMPLATES,
    aidValue,
    getDCs,
    getRequest,
    getStatistic,
    parseDC,
    setDCs,
    signed,
} from "./shared.js";
import { clearRequest } from "./ops.js";

let executing = false;

/**
 * GM-only. Rolls every approved Aid check, converts the results to circumstance
 * modifiers, rolls the main check with them, and posts one public card.
 * No DC is written to chat: rolls are made with createMessage: false.
 */
export async function executeRequest() {
    if (!game.user.isGM) return;
    if (executing) return;

    const request = getRequest();
    if (!request) return ui.notifications.warn("Aid Helper: there is no open Aid request.");
    if (request.aiders.some((a) => !a.approved)) {
        return ui.notifications.warn("Aid Helper: approve or remove every pending Aid first.");
    }

    const dcs = getDCs(request.id);
    const mainDC = parseDC(dcs.main);
    if (mainDC === null) return ui.notifications.warn("Aid Helper: set the check DC first.");

    const mainActor = await fromUuid(request.main.actorUuid);
    const mainStat = getStatistic(mainActor, request.main.statistic);
    if (!mainStat) return ui.notifications.error("Aid Helper: the main check could not be found.");

    executing = true;
    try {
        // 1. Aid checks
        const aids = [];
        for (const [index, entry] of request.aiders.entries()) {
            const actor = await fromUuid(entry.actorUuid);
            const stat = getStatistic(actor, entry.statistic);
            if (!stat) {
                ui.notifications.error(`Aid Helper: couldn't find ${entry.statistic} for an aider. Execution stopped.`);
                return;
            }
            const dc = parseDC(dcs.aid?.[entry.actorUuid]) ?? DEFAULT_AID_DC;
            const roll = await stat.roll({
                dc: { value: dc },
                action: "aid",
                skipDialog: true,
                createMessage: false,
            });
            if (!roll) {
                ui.notifications.error(`Aid Helper: ${actor.name}'s Aid roll failed. Execution stopped.`);
                return;
            }
            const degree = roll.degreeOfSuccess ?? 1;
            const value = aidValue(degree, stat.rank ?? 0);
            const modifier =
                value === 0
                    ? null
                    : new game.pf2e.Modifier({
                          slug: `jtr-aid-${index}`,
                          label: `Aid (${actor.name})`,
                          modifier: value,
                          type: "circumstance",
                      });
            aids.push({ actor, stat, roll, degree, value, modifier });
        }

        // 2. Main check, with the Aid results as circumstance modifiers.
        //    PF2e applies the stacking rules and marks the losers enabled = false.
        const modifiers = aids.map((a) => a.modifier).filter(Boolean);
        const mainRoll = await mainStat.roll({
            dc: { value: mainDC },
            skipDialog: true,
            createMessage: false,
            modifiers,
        });
        if (!mainRoll) {
            ui.notifications.error("Aid Helper: the main roll failed.");
            return;
        }

        const appliedTotal = modifiers.filter((m) => m.enabled).reduce((sum, m) => sum + m.modifier, 0);

        // 3. Result card
        const degreeView = (d) => ({ label: DEGREE_LABELS[d] ?? "—", css: DEGREE_CLASSES[d] ?? "" });
        const context = {
            main: {
                name: mainActor.name,
                img: mainActor.img,
                statLabel: mainStat.label,
                total: mainRoll.total,
                natural: mainRoll.naturalResult,
                totalModifier: (mainRoll.options.totalModifier ?? 0) < 0
                    ? `− ${Math.abs(mainRoll.options.totalModifier)}`
                    : `+ ${mainRoll.options.totalModifier ?? 0}`,
                degree: degreeView(mainRoll.degreeOfSuccess),
            },
            hasAid: aids.length > 0,
            aidAdjustment: signed(appliedTotal),
            aids: aids.map((a) => ({
                name: a.actor.name,
                img: a.actor.img,
                statLabel: a.stat.label,
                total: a.roll.total,
                natural: a.roll.naturalResult,
                degree: degreeView(a.degree),
                value: a.value === 0 ? "—" : signed(a.value),
                status: a.value === 0 ? "none" : a.modifier.enabled ? "applied" : "not-applied",
            })),
        };
        const content = await foundry.applications.handlebars.renderTemplate(TEMPLATES.card, context);
        await ChatMessage.implementation.create({
            speaker: ChatMessage.implementation.getSpeaker({ actor: mainActor }),
            content,
            sound: CONFIG.sounds.dice,
            flags: { [MODULE_ID]: { requestId: request.id } },
        });

        // 4. Close the request everywhere and forget the DCs
        await setDCs({});
        await clearRequest();
    } finally {
        executing = false;
    }
}
