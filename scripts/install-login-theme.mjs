import { cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const themeName = 'haru-diary';
const project = fileURLToPath(new URL('../', import.meta.url));

export async function installLoginTheme(keycloakHome) {
  const destination = join(keycloakHome, 'themes', themeName);
  const fonts = join(destination, 'login', 'resources', 'fonts');
  await cp(join(project, 'keycloak', themeName), destination, { recursive: true });
  await mkdir(fonts, { recursive: true });
  for (const file of ['GowunBatang-Bold.ttf', 'OFL.txt']) {
    await cp(join(project, 'public', 'fonts', file), join(fonts, file));
  }
}
