// Turns a results/raw-*.jsonl file into results/summary-*.md.
//   node summarize.mjs [results/raw-....jsonl]   (default: the newest)
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const dir = join(here, 'results');
const file = process.argv[2] || join(dir, readdirSync(dir).filter((f) => f.startsWith('raw-')).sort().pop());
const runs = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

const median = (xs) => {
    const v = xs.filter((x) => x !== null && x !== undefined && !Number.isNaN(x)).sort((a, b) => a - b);
    if (!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};
const fmt = (x, unit = '') => (x === null ? '-' : `${Math.round(x)}${unit}`);
const libs = [...new Set(runs.map((r) => r.lib))];
const scenes = [...new Set(runs.map((r) => r.scene))];
const rates = [...new Set(runs.map((r) => r.rate))].sort((a, b) => a - b);
const pick = (f) => runs.filter(f);

let out = `# Benchmark results\n\nSource: \`${file.split(/[\\/]/).pop()}\`, ${runs.length} runs of ${runs[0].durationMs / 1000} s.\n`;
out += 'Each cell is the median over the repetitions. CPU "x4" / "x6": Chrome CPU throttling (main thread only, see README).\n';

// 1. Reliability: share of runs that read the code at all, per scene.
out += '\n## Reliability: runs that read the code (all CPU speeds)\n\n';
out += `| scene | ${libs.join(' | ')} |\n|---|${libs.map(() => '---').join('|')}|\n`;
for (const scene of scenes) {
    out += `| ${scene} | ${libs.map((lib) => {
        const rs = pick((r) => r.scene === scene && r.lib === lib);
        const ok = rs.filter((r) => r.correctReads > 0).length;
        const wrong = rs.reduce((s, r) => s + (r.wrongReads || 0), 0);
        const codes = rs[0] && rs[0].expected ? rs[0].expected.length : 1;
        const found = codes > 1 && ok ? `, ${fmt(median(rs.map((r) => r.distinctCorrect)))} of ${codes} codes` : '';
        return `${ok}/${rs.length}${found}${wrong ? ` (${wrong} wrong)` : ''}`;
    }).join(' | ')} |\n`;
}
const total = libs.map((lib) => {
    const rs = pick((r) => r.lib === lib);
    return `${Math.round((100 * rs.filter((r) => r.correctReads > 0).length) / rs.length)}%`;
});
out += `| **all** | ${total.join(' | ')} |\n`;

// 2. Speed: time to the first correct read, per CPU speed (median over scenes where read).
for (const rate of rates) {
    out += `\n## Time to first read, CPU x${rate} (ms, median of repetitions; - = not read)\n\n`;
    out += `| scene | ${libs.join(' | ')} |\n|---|${libs.map(() => '---').join('|')}|\n`;
    for (const scene of scenes) {
        out += `| ${scene} | ${libs.map((lib) => fmt(median(pick((r) => r.scene === scene && r.lib === lib && r.rate === rate).map((r) => r.firstReadMs)))).join(' | ')} |\n`;
    }
}

// 3. Page cost, start-up and steady scanning separately (median over all scenes and repetitions).
for (const [key, title] of [['steady', 'steady scanning (after the first 2 s)'], ['startup', 'start-up (first 2 s: camera, worker, decoder)']]) {
    out += `\n## Cost to the page, ${title}\n\n`;
    out += '| library | CPU | long tasks | blocking time | longest task | worst frame gap | screen fps |\n|---|---|---|---|---|---|---|\n';
    for (const lib of libs) {
        for (const rate of rates) {
            const rs = pick((r) => r.lib === lib && r.rate === rate && r.summary).map((r) => r.summary[key]);
            out += `| ${lib} | x${rate} | ${fmt(median(rs.map((p) => p.longTasks)))} | ${fmt(median(rs.map((p) => p.totalBlockingMs)), ' ms')} | ${fmt(median(rs.map((p) => p.longestTaskMs)), ' ms')} | ${fmt(median(rs.map((p) => p.worstFrameGapMs)), ' ms')} | ${fmt(median(rs.map((p) => p.screenFps)))} |\n`;
        }
    }
}
out += `\n## Main-thread work over the whole run (median, per 10 s)\n\n| library | ${rates.map((x) => `x${x}`).join(' | ')} |\n|---|${rates.map(() => '---').join('|')}|\n`;
for (const lib of libs) {
    out += `| ${lib} | ${rates.map((rate) => fmt(median(pick((r) => r.lib === lib && r.rate === rate && r.summary).map((r) => (r.mainThreadTaskMs * 10000) / r.durationMs)), ' ms')).join(' | ')} |\n`;
}

// 4. Failures of the harness or the library start.
const failed = runs.filter((r) => r.start !== 'ok');
if (failed.length) {
    out += '\n## Runs whose start did not finish cleanly\n\n';
    for (const r of failed) out += `- ${r.scene} / ${r.lib} / x${r.rate} #${r.rep}: ${r.start}\n`;
}

const target = file.replace('raw-', 'summary-').replace('.jsonl', '.md');
writeFileSync(target, out);
console.log(out);
console.log('written', target);
