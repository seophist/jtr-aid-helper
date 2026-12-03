import {
    DEFAULT_AID_DC,
    MODULE_ID,
    TEMPLATES,
    getDCs,
    getRequest,
    getStatistic,
    pickableActors,
    setDCs,
    statisticChoices,
} from "./shared.js";
import { requestOp } from "./ops.js";
import { executeRequest } from "./execute.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** The shared Aid Helper window. One instance per client. */
export class AidHelperApp extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
        id: `${MODULE_ID}-app`,
        classes: [MODULE_ID],
        window: { title: "Aid Helper", icon: "fa-solid fa-handshake-angle", resizable: true },
        position: { width: 480, height: "auto" },
        actions: {
            create: AidHelperApp.#onCreate,
            addAider: AidHelperApp.#onAddAider,
            removeAider: AidHelperApp.#onRemoveAider,
            toggleApproved: AidHelperApp.#onToggleApproved,
            execute: AidHelperApp.#onExecute,
            cancel: AidHelperApp.#onCancel,
        },
    };

    static PARTS = {
        body: { template: TEMPLATES.app },
    };

    /** Local, unshared picker state */
    draft = { actorUuid: null, statistic: null };
    aidDraft = { actorUuid: null, statistic: null };

    async _prepareContext(options) {
        const context = await super._prepareContext(options);
        const isGM = game.user.isGM;
        const request = getRequest();
        const actors = pickableActors();

        const actorChoices = (selectedUuid, exclude = []) =>
            actors
                .filter((a) => !exclude.includes(a.uuid))
                .map((a) => ({ value: a.uuid, label: a.name, selected: a.uuid === selectedUuid }));
        const syncDraft = (draft, choices) => {
            if (!choices.some((c) => c.value === draft.actorUuid)) {
                draft.actorUuid = choices[0]?.value ?? null;
                draft.statistic = null;
            }
            const actor = draft.actorUuid ? fromUuidSync(draft.actorUuid) : null;
            if (!getStatistic(actor, draft.statistic)) draft.statistic = "perception";
            return actor;
        };

        // No open request: show the "start" form
        if (!request) {
            const choices = actorChoices(this.draft.actorUuid);
            const actor = syncDraft(this.draft, choices);
            for (const c of choices) c.selected = c.value === this.draft.actorUuid;
            return {
                ...context,
                isGM,
                request: null,
                start: {
                    actorChoices: choices,
                    statChoices: statisticChoices(actor, this.draft.statistic),
                    canStart: choices.length > 0,
                },
            };
        }

        const dcs = isGM ? getDCs(request.id) : null;
        const mainActor = fromUuidSync(request.main.actorUuid);
        const mainStat = getStatistic(mainActor, request.main.statistic);
        const canEditMain = isGM || request.createdBy === game.user.id;

        const aiders = request.aiders.map((entry) => {
            const actor = fromUuidSync(entry.actorUuid);
            const stat = getStatistic(actor, entry.statistic);
            const mine = entry.userId === game.user.id;
            return {
                actorUuid: entry.actorUuid,
                name: actor?.name ?? "(missing actor)",
                img: actor?.img,
                statLabel: stat?.label ?? entry.statistic,
                statChoices: isGM || mine ? statisticChoices(actor, entry.statistic) : null,
                approved: entry.approved,
                canRemove: isGM || mine,
                dc: isGM ? (dcs.aid?.[entry.actorUuid] ?? "") : null,
            };
        });

        // "Aid this check" picker: my actors not already involved
        const taken = [request.main.actorUuid, ...request.aiders.map((a) => a.actorUuid)];
        const aidChoices = actorChoices(this.aidDraft.actorUuid, taken);
        const aidActor = syncDraft(this.aidDraft, aidChoices);
        for (const c of aidChoices) c.selected = c.value === this.aidDraft.actorUuid;

        const pending = request.aiders.filter((a) => !a.approved).length;
        return {
            ...context,
            isGM,
            request,
            startedBy: game.users.get(request.createdBy)?.name ?? "someone",
            main: {
                name: mainActor?.name ?? "(missing actor)",
                img: mainActor?.img,
                statLabel: mainStat?.label ?? request.main.statistic,
                statChoices: canEditMain ? statisticChoices(mainActor, request.main.statistic) : null,
                dc: isGM ? (dcs.main ?? "") : null,
            },
            aiders,
            defaultAidDC: DEFAULT_AID_DC,
            addAid: {
                actorChoices: aidChoices,
                statChoices: statisticChoices(aidActor, this.aidDraft.statistic),
                available: aidChoices.length > 0,
            },
            pending,
            canExecute: isGM && pending === 0,
            canCancel: isGM || (request.createdBy === game.user.id && request.aiders.length === 0),
        };
    }

    _onRender(context, options) {
        super._onRender?.(context, options);
        const html = this.element;
        const requestId = context.request?.id;

        html.querySelectorAll("select[data-change]").forEach((el) =>
            el.addEventListener("change", (event) => this.#onSelectChange(event, requestId)),
        );
        html.querySelectorAll("input[data-dc]").forEach((el) =>
            el.addEventListener("change", (event) => this.#onDCChange(event, requestId)),
        );
    }

    #onSelectChange(event, requestId) {
        const el = event.currentTarget;
        const value = el.value;
        switch (el.dataset.change) {
            case "draft-actor":
                this.draft = { actorUuid: value, statistic: null };
                return this.render();
            case "draft-stat":
                this.draft.statistic = value;
                return;
            case "aid-draft-actor":
                this.aidDraft = { actorUuid: value, statistic: null };
                return this.render();
            case "aid-draft-stat":
                this.aidDraft.statistic = value;
                return;
            case "main-stat":
                return requestOp("setMainStatistic", { requestId, statistic: value });
            case "aider-stat":
                return requestOp("setAiderStatistic", { requestId, actorUuid: el.dataset.uuid, statistic: value });
        }
    }

    async #onDCChange(event, requestId) {
        if (!game.user.isGM || !requestId) return;
        const el = event.currentTarget;
        const dcs = getDCs(requestId);
        if (el.dataset.dc === "main") dcs.main = el.value;
        else dcs.aid[el.dataset.dc] = el.value;
        await setDCs(dcs);
    }

    static async #onCreate() {
        const { actorUuid, statistic } = this.draft;
        if (!actorUuid || !statistic) return;
        await requestOp("create", { actorUuid, statistic });
    }

    static async #onAddAider() {
        const request = getRequest();
        const { actorUuid, statistic } = this.aidDraft;
        if (!request || !actorUuid || !statistic) return;
        await requestOp("addAider", { requestId: request.id, actorUuid, statistic });
        this.aidDraft = { actorUuid: null, statistic: null };
    }

    static async #onRemoveAider(_event, target) {
        const request = getRequest();
        if (!request) return;
        await requestOp("removeAider", { requestId: request.id, actorUuid: target.dataset.uuid });
    }

    static async #onToggleApproved(_event, target) {
        const request = getRequest();
        const entry = request?.aiders.find((a) => a.actorUuid === target.dataset.uuid);
        if (!entry) return;
        await requestOp("setApproved", { requestId: request.id, actorUuid: entry.actorUuid, approved: !entry.approved });
    }

    static async #onExecute(_event, target) {
        target.disabled = true;
        try {
            await executeRequest();
        } finally {
            if (target.isConnected) target.disabled = false;
        }
    }

    static async #onCancel() {
        const request = getRequest();
        if (!request) return;
        const ok = await foundry.applications.api.DialogV2.confirm({
            window: { title: "Aid Helper" },
            content: "<p>Cancel this Aid request? Nothing will be rolled.</p>",
        });
        if (ok) await requestOp("cancel", { requestId: request.id });
    }
}
