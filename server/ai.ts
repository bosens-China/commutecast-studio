import {
  type OptimizeScriptInput,
  type OptimizeScriptResult,
  runRewriteAgent,
} from './rewriteAgent.ts';

export async function optimizeScript(input: OptimizeScriptInput): Promise<OptimizeScriptResult> {
  return runRewriteAgent(input);
}
