// One explicitly mounted input and a separate, existing output directory.
// Tool calls cannot choose a shell command, absolute path or output root.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lstatSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep, isAbsolute } from 'node:path';

const roots = process.argv.slice(2);
if (roots.length !== 2) throw Error('Expected INPUT_DIRECTORY OUTPUT_DIRECTORY');
const [input, output] = roots.map((path) => realpathSync(path));
const outside = (a, b) => relative(a, b).startsWith('..' + sep);
if (
  ![input, output].every((dir) => lstatSync(dir).isDirectory()) ||
  !outside(input, output) ||
  !outside(output, input)
)
  throw Error('Use two separate folders');

const server = new McpServer({ name: 'negative-converter', version: '1.0.0' });
const schema = {
  files: z
    .array(z.string().min(1))
    .min(1)
    .max(512)
    .default(['.'])
    .describe('Relative files or directories under the mounted input'),
  job: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/)
    .describe('New or resumable subdirectory in the mounted output'),
  film: z.enum(['auto', 'color', 'bw', 'positive', 'bw-positive']).default('auto'),
  format: z.enum(['tiff', 'png', 'jpeg']).default('tiff'),
  crop: z.enum(['auto', 'off']).default('auto'),
  split: z.boolean().default(false),
  scenes: z.boolean().default(false),
  matchRoll: z.boolean().default(false),
  proofs: z.boolean().default(false),
  contact: z.boolean().default(false),
  dust: z.enum(['off', 'fixed', 'standard', 'restore']).default('off'),
  profile: z.string().max(240).optional().describe('Relative .station.json profile inside the input directory'),
  reviewFrom: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\/batch-[a-f0-9-]+\.json$/)
    .optional()
    .describe('Previous job/manifest under output. Use a new job name.'),
  adjustments: z
    .record(
      z.string(),
      z.partialRecord(
        z.enum(['coreExposure', 'coreTemperature', 'coreTint', 'coreContrast', 'coreSaturation']),
        z.number()
      )
    )
    .optional()
};
let busy = false;
for (const dry of [true, false])
  server.registerTool(
    dry ? 'plan_scans' : 'develop_scans',
    {
      description: dry
        ? 'Plan an offline job. Check inputs, existing outputs and conflicts. Split layout is deferred.'
        : 'Render local scans with capture checks. Use a separate job for different settings. Inspect review codes and report errors.',
      inputSchema: schema,
      annotations: { readOnlyHint: dry, destructiveHint: false, openWorldHint: false }
    },
    async (options, { signal }) => {
      if (busy) throw Error('A job is already running');
      const args = [join(import.meta.dirname, '..', 'agent.mjs'), '--inspect', '--recursive'];
      for (const file of options.files) {
        const path = resolve(input, file);
        if (isAbsolute(file) || (path !== input && !path.startsWith(input + sep)) || realpathSync(path) !== path)
          throw Error('Invalid input');
        args.push('--input', path);
      }
      const dest = join(output, options.job);
      if (realpathSync(output) !== output || lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Invalid destination');
      args.push('--output', dest, '--film', options.film, '--format', options.format, '--crop', options.crop);
      if (options.profile) {
        const path = resolve(input, options.profile);
        if (
          isAbsolute(options.profile) ||
          !path.startsWith(input + sep) ||
          !path.endsWith('.station.json') ||
          realpathSync(path) !== path
        )
          throw Error('Invalid profile');
        args.push('--profile', path);
      }
      if (options.reviewFrom) {
        const path = resolve(output, options.reviewFrom);
        if (!path.startsWith(output + sep) || realpathSync(path) !== path) throw Error('Invalid manifest');
        args.push('--review-from', path);
      }
      if (dry) args.push('--dry-run');
      for (const option of ['split', 'scenes', 'proofs', 'contact']) if (options[option]) args.push('--' + option);
      if (options.matchRoll) args.push('--match-roll');
      if (options.dust !== 'off') args.push('--dust-mode', options.dust, '--masks');
      busy = true;
      try {
        const result = await promisify(execFile)(process.execPath, args, {
          signal,
          maxBuffer: 64 * 1024 * 1024,
          env: { ...process.env, NC_AGENT_EDITS: JSON.stringify(options.adjustments || {}) }
        }).catch((e) => {
          if (e.stdout) return e;
          throw e;
        });
        const report = JSON.parse(result.stdout);
        return {
          isError: !!result.code,
          content: [{ type: 'text', text: JSON.stringify(report) }],
          structuredContent: report
        };
      } finally {
        busy = false;
      }
    }
  );
await server.connect(new StdioServerTransport());
