import { MODULE_ID, SOCKET_NAME, getRequest, getStatistic } from "./shared.js";

/**
 * All changes to the shared request go through here.
 * The GM's client applies them (and is the only writer of the world setting);
 * players send them over the module socket.
 */

const PLAYER_OPS = new Set(["create", "setMainStatistic", "addAider", "setAiderStatistic", "removeAider", "cancel"]);

// Serialise writes so near-simultaneous requests don't overwrite each other.
let queue = Promise.resolve();
function enqueue(fn) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
}

class OpError extends Error {}

/** Called by any client (GM or player). */
export async function requestOp(op, data = {}) {
    if (game.user.isGM) {
        try {
            await enqueue(() => applyOp(op, data, game.user));
        } catch (err) {
            report(err);
        }
        return;
    }
    if (!game.users.activeGM) {
        ui.notifications.warn("Aid Helper: a GM must be logged in to change the request.");
        return;
    }
    game.socket.emit(SOCKET_NAME, { type: "op", op, data });
}

/** Register the socket listener (all clients). */
export function registerSocket() {
    game.socket.on(SOCKET_NAME, (message, userId) => {
        if (message?.type === "op") {
            if (!game.user.isActiveGM) return;
            const sender = game.users.get(userId);
            if (!sender || !PLAYER_OPS.has(message.op)) return;
            enqueue(() => applyOp(message.op, message.data ?? {}, sender)).catch((err) => {
                if (err instanceof OpError) {
                    game.socket.emit(SOCKET_NAME, { type: "error", to: sender.id, message: err.message });
                } else {
                    console.error(`${MODULE_ID} |`, err);
                }
            });
        } else if (message?.type === "error" && message.to === game.user.id) {
            ui.notifications.warn(`Aid Helper: ${message.message}`);
        }
    });
}

function report(err) {
    if (err instanceof OpError) ui.notifications.warn(`Aid Helper: ${err.message}`);
    else {
        console.error(`${MODULE_ID} |`, err);
        ui.notifications.error("Aid Helper: unexpected error (see console).");
    }
}

async function resolveActor(uuid) {
    const actor = uuid ? await fromUuid(uuid) : null;
    if (!actor?.isOfType?.("creature")) throw new OpError("That actor could not be found.");
    return actor;
}

function assertOwner(actor, user) {
    if (!user.isGM && !actor.testUserPermission(user, "OWNER")) {
        throw new OpError(`You don't own ${actor.name}.`);
    }
}

function assertStatistic(actor, slug) {
    if (!getStatistic(actor, slug)) throw new OpError(`${actor.name} has no check "${slug}".`);
}

/** GM-side: validate and apply one operation, then write the world setting. */
async function applyOp(op, data, user) {
    let request = getRequest();

    if (op !== "create" && !request) throw new OpError("There is no open Aid request.");
    if (data.requestId && request && data.requestId !== request.id) {
        throw new OpError("That Aid request has already closed.");
    }

    switch (op) {
        case "create": {
            if (request) throw new OpError("An Aid request is already open.");
            const actor = await resolveActor(data.actorUuid);
            assertOwner(actor, user);
            assertStatistic(actor, data.statistic);
            request = {
                id: foundry.utils.randomID(),
                createdBy: user.id,
                createdAt: Date.now(),
                main: { actorUuid: actor.uuid, statistic: data.statistic },
                aiders: [],
            };
            break;
        }

        case "setMainStatistic": {
            if (!user.isGM && request.createdBy !== user.id) {
                throw new OpError("Only the GM or whoever opened the request can change the check.");
            }
            const actor = await resolveActor(request.main.actorUuid);
            assertStatistic(actor, data.statistic);
            request.main.statistic = data.statistic;
            break;
        }

        case "addAider": {
            const actor = await resolveActor(data.actorUuid);
            assertOwner(actor, user);
            if (actor.uuid === request.main.actorUuid) throw new OpError(`${actor.name} can't Aid their own check.`);
            if (request.aiders.some((a) => a.actorUuid === actor.uuid)) {
                throw new OpError(`${actor.name} is already Aiding.`);
            }
            assertStatistic(actor, data.statistic);
            request.aiders.push({
                actorUuid: actor.uuid,
                userId: user.id,
                statistic: data.statistic,
                approved: user.isGM,
            });
            break;
        }

        case "setAiderStatistic": {
            const entry = request.aiders.find((a) => a.actorUuid === data.actorUuid);
            if (!entry) throw new OpError("That aider is no longer listed.");
            if (!user.isGM && entry.userId !== user.id) throw new OpError("You can only change your own Aid.");
            const actor = await resolveActor(entry.actorUuid);
            assertStatistic(actor, data.statistic);
            entry.statistic = data.statistic;
            if (!user.isGM) entry.approved = false; // a changed Aid needs fresh approval
            break;
        }

        case "removeAider": {
            const entry = request.aiders.find((a) => a.actorUuid === data.actorUuid);
            if (!entry) return;
            if (!user.isGM && entry.userId !== user.id) throw new OpError("You can only withdraw your own Aid.");
            request.aiders = request.aiders.filter((a) => a !== entry);
            break;
        }

        case "setApproved": {
            if (!user.isGM) throw new OpError("Only the GM can approve Aid.");
            const entry = request.aiders.find((a) => a.actorUuid === data.actorUuid);
            if (!entry) throw new OpError("That aider is no longer listed.");
            entry.approved = !!data.approved;
            break;
        }

        case "cancel": {
            const canCancel = user.isGM || (request.createdBy === user.id && request.aiders.length === 0);
            if (!canCancel) throw new OpError("Only the GM can cancel once someone is Aiding.");
            request = null;
            break;
        }

        default:
            throw new OpError(`Unknown operation "${op}".`);
    }

    await game.settings.set(MODULE_ID, "activeRequest", request ?? {});
}

/** GM-only: close the request after execution. */
export async function clearRequest() {
    await enqueue(() => game.settings.set(MODULE_ID, "activeRequest", {}));
}
