import { render, type RenderOptions } from "ink";
import * as engine from "../../engine/engine.js";
import type { Change } from "../../jsonmerge/jsonmerge.js";
import { App, Model, type Info } from "./model.js";
import { ColorsProvider, type Palette } from "./styles.js";

/** The terminal the TUI draws on and reads keys from: the process's, or fakes in tests. */
export interface Streams {
  stdin: NonNullable<RenderOptions["stdin"]>;
  stdout: NonNullable<RenderOptions["stdout"]>;
}

/**
 * Builds the plan from cfg and runs it with the TUI. cfg.decide is set to the
 * checklist. Aborting signal (SIGTERM) stops the run like Ctrl-C does.
 */
export async function run(
  cfg: engine.Config,
  info: Info,
  palette: Palette,
  signal: AbortSignal,
  streams: Streams = { stdin: process.stdin, stdout: process.stdout },
): Promise<engine.Summary> {
  // Stops the engine. Aborted by the caller's signal, or by Ctrl-C in the UI
  // (the Model's cancel).
  const controller = new AbortController();
  signal.addEventListener("abort", () => controller.abort(), { once: true });

  // decide needs the model, and the model needs the plan that decide goes
  // into, so the model is assigned below, before anything can ask.
  let model: Model;
  const decide = (dest: string, changes: Change[]) =>
    new Promise<Change[]>((resolve, reject) => {
      model.send({
        type: "prompt",
        dest,
        changes,
        reply: (d) => ("error" in d ? reject(d.error) : resolve(d.kept)),
      });
      // An abort while the checklist is open ends the wait.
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
    {
      stdin: streams.stdin,
      stdout: streams.stdout,
      exitOnCtrlC: false,
      patchConsole: false,
      interactive: true, // live updates even where Ink detects CI
    },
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
  return summary; // settles once the item in flight has stopped
}
