import { MODULE_ID, getRequest } from "./shared.js";
import { registerSocket } from "./ops.js";
import { executeRequest } from "./execute.js";
import { AidHelperApp } from "./app.js";

let app = null;
let lastRequestId = null;

function openApp() {
    app ??= new AidHelperApp();
    app.render({ force: true });
    return app;
}

/** Runs on every client whenever the shared request changes. */
function onRequestChanged(value) {
    const id = value?.id ?? null;
    if (!id) {
        lastRequestId = null;
        if (app?.rendered) app.close();
        return;
    }
    if (id !== lastRequestId) {
        lastRequestId = id;
        openApp(); // a new request pops up for everyone
    } else if (app?.rendered) {
        app.render();
    }
}

Hooks.once("init", () => {
    game.settings.register(MODULE_ID, "activeRequest", {
        scope: "world",
        config: false,
        type: Object,
        default: {},
        onChange: onRequestChanged,
    });
    // Hidden DCs live only in the GM's browser so they never reach players.
    game.settings.register(MODULE_ID, "gmDCs", {
        scope: "client",
        config: false,
        type: Object,
        default: {},
    });
    game.settings.register(MODULE_ID, "launcherMacroCreated", {
        scope: "world",
        config: false,
        type: Boolean,
        default: false,
    });

    game.modules.get(MODULE_ID).api = { open: openApp, execute: executeRequest };
});

Hooks.once("ready", async () => {
    if (game.system.id !== "pf2e") {
        console.warn(`${MODULE_ID} | PF2e system not active; Aid Helper disabled.`);
        return;
    }
    registerSocket();
    lastRequestId = getRequest()?.id ?? null;

    // One-time: create the launcher macro for everyone to use.
    if (game.user.isActiveGM && !game.settings.get(MODULE_ID, "launcherMacroCreated")) {
        await Macro.implementation.create({
            name: "Aid Helper",
            type: "script",
            img: "systems/pf2e/icons/actions/Reaction.webp",
            command: `game.modules.get("${MODULE_ID}")?.api?.open();`,
            ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER },
        });
        await game.settings.set(MODULE_ID, "launcherMacroCreated", true);
        ui.notifications.info("Aid Helper: created the \"Aid Helper\" macro in the Macros directory.");
    }
});
