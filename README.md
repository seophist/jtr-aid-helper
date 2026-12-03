# Aid Helper (PF2e)

A Foundry VTT v14 module for the Pathfinder 2e **Aid** reaction ([Player Core p. 416](https://2e.aonprd.com/Actions.aspx?ID=2292)) on skill and Perception checks.

## How it works at the table

1. Anyone clicks the **Aid Helper** macro and starts a request: who is making the check and which skill (or Perception). The window pops up for everyone.
2. Players click **Aid this check** with one of their characters and pick the skill they'll Aid with. New entries are **Pending**.
3. The GM sets the **Check DC** and each **Aid DC** (blank = 15). Players never see DCs.
4. The GM approves or removes each Aid. Execute is enabled once nothing is pending.
5. **Execute** rolls each Aid check and posts them to chat, waits 3 seconds, then rolls the main check with the Aid circumstance modifiers and reveals it on the same card.

### Aid results

| Aid check | Effect on the main check |
|---|---|
| Critical success | +2 circumstance (+3 if master, +4 if legendary in the check used) |
| Success | +1 circumstance |
| Failure | — |
| Critical failure | −1 circumstance |

Circumstance bonuses don't stack: only the highest bonus and the worst penalty apply. The PF2e system applies this, and the card marks which Aid results counted.

## Install (The Forge)

Forge **Bazaar → Install From Manifest**, paste:

```
https://github.com/seophist/jtr-aid-helper/releases/latest/download/module.json
```

Untick **"Install from the Bazaar if the package is found"**, install, then enable it in your world. On first load the GM gets an **Aid Helper** macro in the Macros directory; players drag it to their hotbar.

If players can't run the macro, give the Player role the **Use Script Macros** permission (Game Settings → User Management / Configure Permissions), or paste this into a macro yourself:

```js
game.modules.get("jtr-aid-helper")?.api?.open();
```

## Notes

- A GM must be logged in: the GM's client is the only one that writes the shared request.
- DCs are stored only in the GM's browser (a client setting), never in world data.
- Not handled in v1: Aid on attack rolls, Hero Point rerolls between the Aid checks and the main check, tracking preparation or reaction use, more than one request at a time.

## Releasing a new version

1. Commit your changes.
2. On GitHub, **Releases → Draft a new release**, create a tag like `v0.1.1`, publish.
3. The workflow attaches `module.json` and `module.zip`. In the Forge Bazaar, **Update All Packages**.
