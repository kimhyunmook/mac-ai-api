import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';

export function loadBuiltinSkills() {
  const root = process.env.MAC_AI_ENGINE
    ? join(dirname(process.env.MAC_AI_ENGINE), '_internal', 'skills')
    : join(__dirname, '../../skills');

  return ['rust-code-review', 'gui-ui-design'].map((name) => {
    const folder = join(root, name);
    const [meta, ...body] = readFileSync(join(folder, 'SKILL.md'), 'utf8').split('\n---\n');
    const description = meta.match(/^description: (.+)$/m)?.[1];
    if (!description) throw new Error('Missing built-in skill description');
    const references = readdirSync(join(folder, 'references'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => ({
        skill_name: name,
        path: 'references/' + file,
        content: readFileSync(join(folder, 'references', file), 'utf8'),
      }));
    return { name, description, instructions: body.join('\n---\n').trim(), references };
  });
}
export type BuiltinSkill = ReturnType<typeof loadBuiltinSkills>[number];
