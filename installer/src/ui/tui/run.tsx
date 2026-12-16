import { render } from "ink";
import * as engine from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { App, Model, type Info } from "./model.js";
import { ColorsProvider, type Palette } from "./styles.js";

/**
 * Builds the plan from cfg and runs it with the TUI. cfg.decide is set to the
 * checklist. Aborting signal (SIGTERM) stops the run like Ctrl-C does.
 */
export async function run(
  cfg: engine.Config,
  info: Info,
  palette: Palette,
  signal: AbortSignal,
): Promise<engine.Summary> {
  const controller = new AbortController();
  signal.addEventListener("abort", () => controller.abort(), { once: true });

  let model: Model;
  const decide = (dest: string, changes: Change[]) =>
    new Promise<Change[]>((resolve, reject) => {
      model.send({
        type: "prompt",
        dest,
        changes,
        reply: (d) => ("error" in d ? reject(d.error) : resolve(d.kept)),
      });
      controller.signal.addEventListener("abort", () => reject(new engine.AbortedError()), {
        once: true,
      });
    });
  const plan = engine.plan({ ...cfg, decide });
  model = new Model(info, plan, () => controller.abort());

  const app = render(
    <ColorsProvider value={palette}>
      <App model={model} />
    </ColorsProvider>,
    { exitOnCtrlC: false, patchConsole: false },
  );

  const reporter: engine.Reporter = {
    start: (section, item) => model.send({ type: "start", section, item }),
    finish: (section, item, results) => model.send({ type: "finish", section, item, results }),
  };
  const summary = engine.run(plan, reporter, controller.signal).then((sum) => {
    model.send({ type: "done", summary: sum });
    return sum;
  });

  await app.waitUntilExit();
  controller.abort(); // a second Ctrl-C quits the UI before the engine finishes
  return summary;
}
