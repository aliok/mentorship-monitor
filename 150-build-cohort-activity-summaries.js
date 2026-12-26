import {ProcessFileHelper} from "@opentr/cuttlecat/dist/processFileHelper.js";
import {readSlurpJsonFileSync} from "@opentr/cuttlecat/dist/utils.js";
import * as fs from "fs";
import {dirname, join} from "path";
import {fileURLToPath} from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

function main() {
    const FETCH_COHORT_ACTIVITY_SUMMARIES_PROCESS_DIR = join(__dirname, "100-fetch-cohort-activity-summaries");

    const processFileHelper = new ProcessFileHelper(FETCH_COHORT_ACTIVITY_SUMMARIES_PROCESS_DIR);
    const dataDirs = processFileHelper.getProcessStateDirectories();

    const programs = JSON.parse(fs.readFileSync(join(__dirname, "programs.json"), "utf8"));
    const idsByLogin = new Map();
    for (const {term, cohort} of programs) {
        for (const {username, previousUsernames = [], githubId} of cohort) {
            if (githubId == null) continue;
            for (const login of [username, ...previousUsernames]) {
                idsByLogin.set(`${term}:${login.toLowerCase()}`, githubId);
            }
        }
    }
    const terms = new Map();

    for (const dataDir of dataDirs) {
        const state = processFileHelper.readProcessStateFile(dataDir);
        if (state == null) {
            console.log(`Process state is null: ${dataDir}`);
            continue;
        }

        const outputFiles = processFileHelper.getProcessOutputFiles(dataDir);
        for (const outputFile of outputFiles) {
            const filePath = join(FETCH_COHORT_ACTIVITY_SUMMARIES_PROCESS_DIR, dataDir, outputFile);
            const fileEntries = readSlurpJsonFileSync(filePath);

            for (const {taskId, result} of fileEntries) {
                const {term, weekOf} = result;
                if (!terms.has(term)) terms.set(term, new Map());
                const weeks = terms.get(term);

                // Legacy output omits the requested login, including on null
                // weeks. The resolved task still records it.
                const username = result.username ?? state.resolved?.[taskId]?.task.username ?? result.mentee?.login;
                const githubId = result.githubId ?? result.mentee?.databaseId ??
                    idsByLogin.get(`${term}:${username?.toLowerCase()}`);
                if (githubId == null) {
                    // No reliable ID: don't collapse unrelated missing accounts.
                    if (!result.mentee && username) result.username = username;
                    weeks.set(taskId, result);
                    continue;
                }
                const key = `${githubId}:${weekOf}`;
                if (!weeks.get(key)?.mentee || result.mentee) {
                    weeks.set(key, {...result, username, githubId});
                }
            }
        }
    }

    for (const [term, weeks] of terms) {
        const filePath = join(__dirname, "150-build-cohort-activity-summaries", `${term}.json`);
        fs.writeFileSync(filePath, JSON.stringify([...weeks.values()], null, 2));
    }
}

main();
