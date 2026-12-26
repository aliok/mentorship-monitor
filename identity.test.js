import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import * as fs from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {FetchCohortActivitySummariesTask} from "./100-fetch-cohort-activity-summaries.js";

const weekOf = "2026-06-01";
const mentee = {username: "after", githubId: 42, githubNodeId: "node42", previousUsernames: ["before"]};

function save(spec, user) {
    const task = new FetchCohortActivitySummariesTask({id: "task", term: "summer", weekOf, ...spec});
    const context = {currentRunOutput: [], logger: {warn() {}}};
    task.saveOutput(context, {user});
    return context.currentRunOutput[0].result;
}

test("a persisted task follows its pinned node and keeps its original date window", () => {
    const task = new FetchCohortActivitySummariesTask({
        ...mentee, since: "2026-06-01T00:00:00.000Z", until: "2026-06-08T00:00:00.000Z",
    });
    assert.deepEqual(task.buildQueryParameters(), {
        nodeId: "node42", since: "2026-06-01T00:00:00.000Z", until: "2026-06-08T00:00:00.000Z",
    });
});

test("missing accounts retain the requested identity and week", () => {
    assert.deepEqual(save(mentee, null), {
        username: "after", githubId: 42, mentee: null, term: "summer", weekOf,
    });
});

test("a name change is allowed, a replacement account is not", () => {
    const renamed = {login: "another-name", databaseId: 42};
    assert.deepEqual(save(mentee, renamed).mentee, renamed);
    assert.equal(save(mentee, {login: "after", databaseId: 99}).mentee, null);
    assert.equal(save({username: "another-name"}, renamed).githubId, 42);
});

test("rollup joins old task IDs, prefers activity in either order and keeps terms separate", t => {
    const dir = fs.mkdtempSync(join(tmpdir(), "cohort-"));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const script = "150-build-cohort-activity-summaries.js";
    const input = join(dir, "100-fetch-cohort-activity-summaries");
    const output = join(dir, "150-build-cohort-activity-summaries");
    fs.copyFileSync(new URL(script, import.meta.url), join(dir, script));
    fs.copyFileSync(new URL("package.json", import.meta.url), join(dir, "package.json"));
    fs.symlinkSync(new URL("node_modules", import.meta.url), join(dir, "node_modules"), "dir");
    fs.mkdirSync(output);
    fs.writeFileSync(join(dir, "programs.json"), JSON.stringify([
        {term: "summer", cohort: [mentee]}, {term: "fall", cohort: [mentee]},
    ]));
    const old = {term: "summer", weekOf, mentee: null};
    const found = save(mentee, {login: "after", databaseId: 42});
    const next = {...old, weekOf: "2026-06-08", mentee: {login: "before"}};
    const retry = {...found, weekOf: next.weekOf, mentee: null};
    const missing = {...old, weekOf: "2026-06-15"};
    const other = {...found, term: "fall"};
    const unknown = {...old, username: "unverified"};
    const blank = {...old, username: ""};
    for (const [run, rows] of [["1", [old, next, missing, unknown, blank, blank]], ["2", [found, retry, other]]]) {
        const path = join(input, run);
        fs.mkdirSync(path, {recursive: true});
        const entries = rows.map((result, i) => ({taskId: `${run}-${i}`, result}));
        const resolved = Object.fromEntries(entries.map(e => [e.taskId, {task: {username: "before"}}]));
        fs.writeFileSync(join(path, "state.json"), JSON.stringify({resolved}));
        fs.writeFileSync(join(path, "output-1.json"), entries.map(e => JSON.stringify(e)).join("\n") + "\n");
    }
    execFileSync(process.execPath, [script], {cwd: dir});
    const read = term => JSON.parse(fs.readFileSync(join(output, `${term}.json`), "utf8"));
    assert.deepEqual(read("summer"), [found, {...next, username: "before", githubId: 42},
        {...missing, username: "before", githubId: 42}, unknown, blank, blank]);
    assert.deepEqual(read("fall"), [other]);
});
