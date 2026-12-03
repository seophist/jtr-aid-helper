export const MODULE_ID = "jtr-aid-helper";
export const SOCKET_NAME = `module.${MODULE_ID}`;
export const DEFAULT_AID_DC = 15;
export const TEMPLATES = {
    app: `modules/${MODULE_ID}/templates/aid-helper.hbs`,
    card: `modules/${MODULE_ID}/templates/result-card.hbs`,
};
export const DEGREE_LABELS = ["Critical Failure", "Failure", "Success", "Critical Success"];
export const DEGREE_SHORT = ["Crit fail", "Failure", "Success", "Crit succ"];
export const MAIN_REVEAL_DELAY_MS = 3000;
export const DEGREE_CLASSES =["critical-failure", "failure", "success", "critical-success"];

/** The shared request (world setting). Returns null when no request is open. */
export function getRequest() {
    const value = game.settings.get(MODULE_ID, "activeRequest");
    return value?.id ? foundry.utils.deepClone(value) : null;
}

/** GM-only hidden DCs (client setting), scoped to a request id. */
export function getDCs(requestId) {
    const stored = game.settings.get(MODULE_ID, "gmDCs") ?? {};
    if (stored.requestId === requestId) return { main: null, aid: {}, ...foundry.utils.deepClone(stored) };
    return { requestId, main: null, aid: {} };
}

export async function setDCs(dcs) {
    return game.settings.set(MODULE_ID, "gmDCs", dcs);
}

/** Parse a DC field value; returns a number or null for blank/invalid. */
export function parseDC(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** Perception or a skill (including Lore) statistic on a PF2e creature. */
export function getStatistic(actor, slug) {
    if (!actor || !slug) return null;
    if (slug === "perception") return actor.perception ?? null;
    return actor.skills?.[slug] ?? null;
}

/** Choosable checks for an actor: Perception, core skills (A–Z), then Lores (A–Z). */
export function statisticChoices(actor, selected = null) {
    if (!actor) return [];
    const signed = (n) => (n >= 0 ? `+${n}` : `${n}`);
    const skills = Object.entries(actor.skills ?? {}).map(([slug, s]) => ({
        slug,
        label: s.label,
        mod: s.mod,
        lore: !!s.lore,
    }));
    skills.sort((a, b) => Number(a.lore) - Number(b.lore) || a.label.localeCompare(b.label));
    const list = [];
    if (actor.perception) list.push({ slug: "perception", label: actor.perception.label, mod: actor.perception.mod });
    list.push(...skills);
    return list.map((c) => ({
        value: c.slug,
        label: `${c.label} (${signed(c.mod)})`,
        selected: c.slug === selected,
    }));
}

/**
 * Actors the current user may pick.
 * GM: player-owned characters plus the actors of currently controlled tokens.
 * Player: creatures they own.
 */
export function pickableActors() {
    const seen = new Map();
    const add = (actor) => {
        if (actor?.isOfType?.("creature") && !seen.has(actor.uuid)) seen.set(actor.uuid, actor);
    };
    if (game.user.isGM) {
        for (const a of game.actors) if (a.type === "character" && a.hasPlayerOwner) add(a);
        for (const t of canvas?.tokens?.controlled ?? []) add(t.actor);
    } else {
        for (const a of game.actors) if (a.isOwner) add(a);
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Aid bonus from degree of success and the aider's proficiency rank in the statistic rolled. */
export function aidValue(degree, rank) {
    switch (degree) {
        case 3:
            return rank >= 4 ? 4 : rank === 3 ? 3 : 2;
        case 2:
            return 1;
        case 0:
            return -1;
        default:
            return 0;
    }
}

export function signed(n) {
    return n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0";
}
