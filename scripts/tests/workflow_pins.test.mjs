import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const USES_LINE = /^\s*(?:-\s+)?uses:\s*(\S+)/;
const PINNED_ACTION = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.\/-]+@[0-9a-f]{40}$/;
const LOCAL_ACTION = /^\.\//;

const workflowFiles = () => {
    const workflowsFolder = join(repositoryRoot, ".github", "workflows");
    const actionsFolder = join(repositoryRoot, ".github", "actions");
    const workflows = readdirSync(workflowsFolder)
        .filter((name) => /\.ya?ml$/.test(name))
        .map((name) => join(".github", "workflows", name));
    const actions = existsSync(actionsFolder)
        ? readdirSync(actionsFolder)
              .map((name) => join(".github", "actions", name, "action.yml"))
              .filter((path) => existsSync(join(repositoryRoot, path)))
        : [];
    return [...workflows, ...actions];
};

const CENTRAL_REFERENCE = /^sereselene\/ci\/[^@]+@(?<sha>[0-9a-f]{40})$/;
const CENTRAL_PACKAGE = "@sereselene/ci";

const remoteUses = (relativePath) =>
    readFileSync(join(repositoryRoot, relativePath), "utf8")
        .split(/\r?\n/)
        .map((line, index) => ({ line: index + 1, match: USES_LINE.exec(line) }))
        .filter(({ match }) => match !== null && !LOCAL_ACTION.test(match[1]))
        .map(({ line, match }) => ({ line, action: match[1] }));

const centralCalls = () =>
    workflowFiles().flatMap((path) =>
        remoteUses(path)
            .filter(({ action }) => action.startsWith("sereselene/ci/"))
            .map(({ line, action }) => ({ where: `${path.split("\\").join("/")}:${line}`, action })),
    );

const lockedCentralCommit = () => {
    const lock = JSON.parse(readFileSync(join(repositoryRoot, "package-lock.json"), "utf8"));
    const resolved = lock.packages?.[`node_modules/${CENTRAL_PACKAGE}`]?.resolved ?? "";
    return /#(?<sha>[0-9a-f]{40})$/.exec(resolved)?.groups.sha ?? null;
};

describe("workflow pins", () => {
    test("finds release.yml and at least one sereselene/ci call", () => {
        const files = workflowFiles().map((path) => path.split("\\").join("/"));
        assert.ok(files.includes(".github/workflows/release.yml"), files.join(", "));
        assert.ok(centralCalls().length > 0, "no workflow calls sereselene/ci");
    });

    test("pins every action to a full commit SHA", () => {
        const unpinned = workflowFiles().flatMap((path) =>
            remoteUses(path)
                .filter(({ action }) => !PINNED_ACTION.test(action))
                .map(({ line, action }) => `${path.split("\\").join("/")}:${line} ${action}`),
        );
        assert.deepEqual(unpinned, []);
    });

    test("every sereselene/ci call uses one SHA, the commit package-lock.json resolved for @sereselene/ci", () => {
        const locked = lockedCentralCommit();
        assert.ok(locked !== null, `package-lock.json does not resolve ${CENTRAL_PACKAGE} to a full commit SHA`);
        const problems = centralCalls()
            .filter(({ action }) => CENTRAL_REFERENCE.exec(action)?.groups.sha !== locked)
            .map(({ where, action }) => `${where} ${action} is not pinned to ${locked}, the commit package-lock.json resolved`);
        assert.deepEqual(problems, []);
    });
});
