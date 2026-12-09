/**
 * Patch @expo/cli so `tryGetUserAsync` never prompts for login.
 * Always proceeds anonymously when no Expo account is stored locally.
 * Safe to re-run (idempotent). Works with nested or hoisted @expo/cli (SDK 54–58).
 */
const fs = require('fs');
const path = require('path');

const MARKER = 'BAGNOS_SKIP_EXPO_LOGIN_PROMPT';

const CANDIDATES = [
  path.join(__dirname, '..', 'node_modules', 'expo', 'node_modules', '@expo', 'cli', 'build', 'src', 'api', 'user', 'actions.js'),
  path.join(__dirname, '..', 'node_modules', '@expo', 'cli', 'build', 'src', 'api', 'user', 'actions.js'),
];

const REPLACEMENT = `async function tryGetUserAsync() {
    const user = await (0, _user.getUserAsync)().catch(()=>null);
    if (user) {
        return user;
    }
    // ${MARKER}: never block tunnel / Expo Go on the Log in prompt
    return null;
}`;

function patchFile(actionsPath) {
  let text = fs.readFileSync(actionsPath, 'utf8');
  if (text.includes(MARKER)) {
    console.log(`patch-expo-anonymous: already applied (${path.relative(process.cwd(), actionsPath)})`);
    return true;
  }
  const re = /async function tryGetUserAsync\(\) \{[\s\S]*?\n\}/;
  if (!re.test(text)) {
    console.warn(`patch-expo-anonymous: tryGetUserAsync not found in ${actionsPath}`);
    return false;
  }
  text = text.replace(re, REPLACEMENT);
  fs.writeFileSync(actionsPath, text, 'utf8');
  console.log(`patch-expo-anonymous: Expo login prompt disabled (${path.relative(process.cwd(), actionsPath)})`);
  return true;
}

function main() {
  const found = CANDIDATES.filter((p) => fs.existsSync(p));
  if (!found.length) {
    console.warn('patch-expo-anonymous: @expo/cli actions.js not found — skip');
    process.exit(0);
  }
  for (const p of found) patchFile(p);
}

main();
