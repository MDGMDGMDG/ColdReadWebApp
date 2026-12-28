import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../.github/scripts/bump-version.mjs', import.meta.url));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const bump = (cwd, sha) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, sha], { cwd });
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(output) : reject(new Error(output)));
});

test('versiecommits overleven gelijktijdige pushes en een opnieuw gestarte workflow', async () => {
    const root = mkdtempSync(join(tmpdir(), 'coldread-version-'));
    try {
        const remote = join(root, 'remote.git');
        const first = join(root, 'first');
        const second = join(root, 'second');
        git(root, 'init', '--bare', '--initial-branch=main', remote);
        git(root, 'clone', remote, first);
        git(first, 'config', 'user.name', 'Test');
        git(first, 'config', 'user.email', 'test@example.invalid');
        writeFileSync(join(first, 'AGENTS.md'), '# Agents\n\nApp-versie: 0.1.0\n');
        git(first, 'add', 'AGENTS.md');
        git(first, 'commit', '-m', 'Initial');
        git(first, 'push', 'origin', 'main');
        git(root, 'clone', remote, second);
        git(second, 'config', 'user.name', 'Test');
        git(second, 'config', 'user.email', 'test@example.invalid');
        const sha1 = '1'.repeat(40);
        const sha2 = '2'.repeat(40);
        await Promise.all([bump(first, sha1), bump(second, sha2)]);
        await bump(first, sha1);
        git(first, 'fetch', 'origin', 'main');
        assert.match(git(first, 'show', 'FETCH_HEAD:AGENTS.md'), /^App-versie: 0\.1\.2$/m);
        const log = git(first, 'log', '--format=%B', 'FETCH_HEAD');
        assert.equal(log.split(`Version-Push: ${sha1}`).length - 1, 1);
        assert.equal(log.split(`Version-Push: ${sha2}`).length - 1, 1);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('de ingebedde versie is uniek en volgt het afgesproken formaat', () => {
    const agents = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8');
    assert.equal([...agents.matchAll(/^App-versie: \d+\.\d+\.\d+\r?$/gm)].length, 1);
});
