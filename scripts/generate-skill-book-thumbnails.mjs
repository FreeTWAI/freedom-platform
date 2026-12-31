import {mkdir, readdir, writeFile} from 'node:fs/promises';
import sharp from 'sharp';

const covers = 'apps/portal-web/public/art/skills';
const thumbs = `${covers}/thumbs`;
const width = 288;
const originals = {};

await mkdir(thumbs, {recursive: true});
for (const file of (await readdir(covers)).sort()) {
  if (!/^[a-z0-9-]+\.webp$/.test(file)) continue;
  const image = sharp(`${covers}/${file}`);
  const {width: originalWidth, hasAlpha} = await image.metadata();
  // Preserve both 3:2 and square originals. The shelf crops with object-fit: cover.
  // Effort 6 spends several seconds per transparent cover encoding the alpha channel.
  await image.resize({width}).webp({quality: 90, effort: hasAlpha ? 5 : 6}).toFile(`${thumbs}/${file}`);
  originals[`/art/skills/${file}`] = originalWidth;
}

await writeFile('apps/portal-web/src/modules/skill-book-thumbnails.json',
  JSON.stringify({width, originals}, null, 2) + '\n');
