import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const sha = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error('Een volledige push-SHA is vereist.');

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const marker = `Version-Push: ${sha}`;

for (let attempt = 1; attempt <= 20; attempt++) {
    git('fetch', 'origin', 'main');
    git('switch', '--detach', 'FETCH_HEAD');
    const messages = git('log', '--format=%B', '--fixed-strings', '--grep', marker);
    if (messages.split(/\r?\n/).includes(marker)) {
        console.log(`Versie voor ${sha} is al verhoogd.`);
        process.exit(0);
    }

    const contents = readFileSync('AGENTS.md', 'utf8');
    const matches = [...contents.matchAll(/^App-versie: (\d+)\.(\d+)\.(\d+)\r?$/gm)];
    if (matches.length !== 1) throw new Error('AGENTS.md moet precies één geldige App-versie bevatten.');
    const [line, major, minor, patch] = matches[0];
    const next = `${major}.${minor}.${BigInt(patch) + 1n}`;
    writeFileSync('AGENTS.md', contents.replace(line, `App-versie: ${next}${line.endsWith('\r') ? '\r' : ''}`));
    git('add', 'AGENTS.md');
    git('commit', '-m', `Verhoog app-versie naar ${next}`, '-m', `${marker}\n\nCo-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>`);
    const push = spawnSync('git', ['push', 'origin', 'HEAD:refs/heads/main'], { encoding: 'utf8' });
    if (push.status === 0) {
        console.log(`App-versie verhoogd naar ${next}.`);
        process.exit(0);
    }
    console.error(`Versie pushen mislukt (poging ${attempt}): ${push.stderr}`);
}
throw new Error('Versie kon na 20 pogingen niet naar main worden gepusht. Controleer rechten en branch protection.');
