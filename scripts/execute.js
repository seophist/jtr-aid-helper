import {
    DEFAULT_AID_DC,
    DEGREE_CLASSES,
    DEGREE_LABELS,
    DEGREE_SHORT,
    MAIN_REVEAL_DELAY_MS,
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

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const degreeView = (d) => ({
    label: DEGREE_LABELS[d] ?? "—",
    short: DEGREE_SHORT[d] ?? "—",
    css: DEGREE_CLASSES[d] ?? "",
});

function playDiceSound() {
    foundry.audio.AudioHelper.play({ src: CONFIG.sounds.dice, volume: 0.8, autoplay: true, loop: false }, true);
}

/**
 * GM-only. Rolls every approved Aid check and posts the card with those results,
 * waits MAIN_REVEAL_DELAY_MS, then rolls the main check (with the Aid results as
 * circumstance modifiers) and updates the same card to reveal it.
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

        const context = {
            main: {
                name: mainActor.name,
                img: mainActor.img,
                statLabel: mainStat.label,
                pending: true,
            },
            hasAid: aids.length > 0,
            aids: aids.map((a) => ({
                name: a.actor.name,
                statLabel: a.stat.label,
                total: a.roll.total,
                natural: a.roll.naturalResult,
                degree: degreeView(a.degree),
                value: a.value === 0 ? "—" : signed(a.value),
                status: "",
            })),
        };

        // 2. Post the card with the Aid results; main check still hidden
        const render = () => foundry.applications.handlebars.renderTemplate(TEMPLATES.card, context);
        let message = null;
        if (context.hasAid) {
            message = await ChatMessage.implementation.create({
                speaker: ChatMessage.implementation.getSpeaker({ actor: mainActor }),
                content: await render(),
                sound: CONFIG.sounds.dice,
                flags: { [MODULE_ID]: { requestId: request.id } },
            });
            await wait(MAIN_REVEAL_DELAY_MS);
        }

        // 3. Main check, with the Aid results as circumstance modifiers.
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

        const totalModifier = mainRoll.options.totalModifier ?? 0;
        context.main = {
            ...context.main,
            pending: false,
            total: mainRoll.total,
            natural: mainRoll.naturalResult,
            totalModifier: totalModifier < 0 ? `− ${Math.abs(totalModifier)}` : `+ ${totalModifier}`,
            degree: degreeView(mainRoll.degreeOfSuccess),
        };
        context.aidAdjustment = signed(modifiers.filter((m) => m.enabled).reduce((sum, m) => sum + m.modifier, 0));
        aids.forEach((a, i) => {
            context.aids[i].status = a.modifier ? (a.modifier.enabled ? "applied" : "not-applied") : "";
        });

        // 4. Reveal: update the card (or post it, if nobody Aided)
        if (message) {
            await message.update({ content: await render() });
            playDiceSound();
        } else {
            await ChatMessage.implementation.create({
                speaker: ChatMessage.implementation.getSpeaker({ actor: mainActor }),
                content: await render(),
                sound: CONFIG.sounds.dice,
                flags: { [MODULE_ID]: { requestId: request.id } },
            });
        }

        // 5. Close the request everywhere and forget the DCs
        await setDCs({});
        await clearRequest();
    } finally {
        executing = false;
    }
}
