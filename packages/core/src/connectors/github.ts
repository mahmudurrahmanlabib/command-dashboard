/**
 * GitHub (or GitHub Enterprise Server): an account's or organization's
 * repositories as resources, and recent releases, merged pull requests,
 * deployments and workflow runs as activity on each repository. Daily
 * merged pull requests and deployments, and open issues, as metrics.
 */
import { z } from "zod";
import { ConnectorError, type ConnectorContext, type ConnectorDefinition, type DiscoveredActivity, type DiscoveredResource } from "../connectors";
import { HttpError } from "../safe-fetch";

const DAY = 86_400_000;

const config = z.object({
  owner: z.string().trim().min(1).max(100),
  /** Repository names under the owner. Empty: every repository that isn't archived. */
  repos: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  apiUrl: z.string().url().default("https://api.github.com"),
});
const secret = z.object({ token: z.string().min(10) });
type Config = z.infer<typeof config>;
type Secret = z.infer<typeof secret>;
type Ctx = ConnectorContext<Config, Secret>;

type Repo = { id: number; name: string; full_name: string; html_url: string; description: string | null; archived: boolean; fork: boolean; private: boolean; default_branch: string; language: string | null; stargazers_count: number; open_issues_count: number; pushed_at: string | null; owner: { login: string } };
type Release = { id: number; name: string | null; tag_name: string; html_url: string; published_at: string | null; draft: boolean; author?: { login: string } };
type Pull = { id: number; number: number; title: string; html_url: string; merged_at: string | null; user?: { login: string } };
type Deployment = { id: number; environment: string; created_at: string; ref: string; creator?: { login: string } };
type Run = { id: number; name: string | null; conclusion: string | null; status: string; html_url: string; updated_at: string; event: string; head_branch: string | null };

const base = (ctx: Ctx) => ctx.config.apiUrl.replace(/\/+$/, "");

async function gh<T>(ctx: Ctx, path: string): Promise<T> {
  try {
    return await ctx.http.json<T>({
      url: `${base(ctx)}${path}`,
      headers: { authorization: `Bearer ${ctx.secret.token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
      signal: ctx.signal,
    });
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) throw new ConnectorError("GitHub rejected the token. Create a new fine-grained token");
    if (e instanceof HttpError && e.status === 403 && /rate limit/i.test(e.body)) throw new ConnectorError("GitHub's rate limit was reached. The next sync tries again");
    throw e;
  }
}

async function listRepos(ctx: Ctx): Promise<Repo[]> {
  if (ctx.config.repos.length) {
    const out: Repo[] = [];
    for (const name of ctx.config.repos) out.push(await gh<Repo>(ctx, `/repos/${encodeURIComponent(ctx.config.owner)}/${encodeURIComponent(name)}`));
    return out;
  }
  const out: Repo[] = [];
  // An organization's repositories; for a user account the org endpoint is a 404.
  for (const path of [`/orgs/${encodeURIComponent(ctx.config.owner)}/repos`, `/users/${encodeURIComponent(ctx.config.owner)}/repos`]) {
    try {
      for (let page = 1; page <= 5; page++) {
        const batch = await gh<Repo[]>(ctx, `${path}?per_page=100&page=${page}&sort=pushed`);
        out.push(...batch);
        if (batch.length < 100) break;
      }
      break;
    } catch (e) {
      if (e instanceof HttpError && e.status === 404 && path.startsWith("/orgs")) continue;
      throw e;
    }
  }
  return out.filter((r) => !r.archived).slice(0, 100);
}

export const github: ConnectorDefinition<Config, Secret> = {
  provider: "github",
  displayName: "GitHub",
  description: "Repositories as resources; releases, merged pull requests, deployments and workflow runs as activity.",
  category: "development",
  logo: "github",
  docsUrl: "https://docs.github.com/rest",
  auth: { kind: "token" },
  configFields: [
    { key: "owner", label: "Account or organization", kind: "text", required: true, placeholder: "atlasagents" },
    { key: "repos", label: "Only these repositories (optional)", kind: "list", help: "Repository names, separated by commas." },
    { key: "apiUrl", label: "API address", kind: "url", placeholder: "https://api.github.com", help: "Change it for GitHub Enterprise Server." },
  ],
  credentialFields: [{ key: "token", label: "Fine-grained token", kind: "secret", required: true, placeholder: "github_pat_…", help: "Read-only: Metadata, Contents, Pull requests, Actions, Deployments, Issues." }],
  configSchema: config,
  secretSchema: secret,
  capabilities: ["resources", "activity", "metrics"],
  requiredPermissions: ["Metadata: Read", "Contents: Read", "Pull requests: Read", "Actions: Read", "Deployments: Read", "Issues: Read"],
  minSyncIntervalSeconds: 900,
  privateNetwork: true,
  appUrl: (c) => (c.apiUrl.includes("api.github.com") ? `https://github.com/${encodeURIComponent(c.owner)}` : undefined),
  async validate(ctx) {
    const me = await gh<{ login: string }>(ctx, "/user");
    return { ok: true, detail: `Signed in as ${me.login}` };
  },
  async sync(ctx) {
    const repos = await listRepos(ctx);
    const since = ctx.now.getTime() - 14 * DAY;
    const resources: DiscoveredResource[] = [];
    const activity: DiscoveredActivity[] = [];
    const merged = new Map<string, number>();
    const deploys = new Map<string, number>();
    const days: string[] = [];
    for (let i = 13; i >= 0; i--) days.push(new Date(ctx.now.getTime() - i * DAY).toISOString().slice(0, 10));
    for (const d of days) {
      merged.set(d, 0);
      deploys.set(d, 0);
    }
    let openIssues = 0;
    for (const r of repos) {
      const externalId = `repo:${r.id}`;
      openIssues += r.open_issues_count;
      resources.push({
        externalId,
        type: "repository",
        displayName: r.full_name,
        url: r.html_url,
        description: r.description ?? undefined,
        metadata: { github: { owner: r.owner.login, repo: r.name, visibility: r.private ? "private" : "public", defaultBranch: r.default_branch, language: r.language, stars: r.stargazers_count, openIssues: r.open_issues_count, pushedAt: r.pushed_at, fork: r.fork } },
      });
      const repoPath = `/repos/${encodeURIComponent(r.owner.login)}/${encodeURIComponent(r.name)}`;
      const [releases, pulls, deployments, runs] = await Promise.all([
        gh<Release[]>(ctx, `${repoPath}/releases?per_page=10`).catch(() => [] as Release[]),
        gh<Pull[]>(ctx, `${repoPath}/pulls?state=closed&sort=updated&direction=desc&per_page=50`).catch(() => [] as Pull[]),
        gh<Deployment[]>(ctx, `${repoPath}/deployments?per_page=30`).catch(() => [] as Deployment[]),
        gh<{ workflow_runs?: Run[] }>(ctx, `${repoPath}/actions/runs?per_page=20`).then((x) => x.workflow_runs ?? []).catch(() => [] as Run[]),
      ]);
      for (const rel of releases.filter((x) => !x.draft && x.published_at && Date.parse(x.published_at) >= since)) {
        activity.push({ externalId: `release:${rel.id}`, kind: "release", title: `${r.name} ${rel.name || rel.tag_name} released`, url: rel.html_url, actor: rel.author?.login, occurredAt: new Date(rel.published_at!), resourceExternalId: externalId });
      }
      for (const p of pulls.filter((x) => x.merged_at && Date.parse(x.merged_at) >= since)) {
        const d = p.merged_at!.slice(0, 10);
        if (merged.has(d)) merged.set(d, merged.get(d)! + 1);
        activity.push({ externalId: `pr:${p.id}`, kind: "pull_request", title: `Merged #${p.number}: ${p.title}`, url: p.html_url, actor: p.user?.login, occurredAt: new Date(p.merged_at!), resourceExternalId: externalId });
      }
      for (const dep of deployments.filter((x) => Date.parse(x.created_at) >= since)) {
        const d = dep.created_at.slice(0, 10);
        if (deploys.has(d)) deploys.set(d, deploys.get(d)! + 1);
        activity.push({ externalId: `deploy:${dep.id}`, kind: "deployment", title: `${r.name} deployed to ${dep.environment}`, detail: dep.ref, actor: dep.creator?.login, url: `${r.html_url}/deployments`, occurredAt: new Date(dep.created_at), resourceExternalId: externalId });
      }
      for (const run of runs.filter((x) => x.status === "completed" && (x.conclusion === "success" || x.conclusion === "failure") && Date.parse(x.updated_at) >= since).slice(0, 5)) {
        activity.push({ externalId: `run:${run.id}`, kind: "workflow_run", title: `${run.name ?? "Workflow"} ${run.conclusion === "success" ? "passed" : "failed"} on ${r.name}`, detail: run.head_branch ?? undefined, url: run.html_url, occurredAt: new Date(run.updated_at), resourceExternalId: externalId, metadata: { conclusion: run.conclusion, event: run.event } });
      }
    }
    return {
      resources,
      activity,
      metrics: [
        { key: "pull_requests_merged", points: [...merged].map(([day, value]) => ({ day, value })) },
        { key: "deployments", points: [...deploys].map(([day, value]) => ({ day, value })) },
        // GitHub counts open pull requests as issues too; it's the number it shows on the repository.
        { key: "issues_open", points: [{ day: days[days.length - 1]!, value: openIssues }] },
      ],
      state: { account: ctx.config.owner, repositories: repos.length },
    };
  },
};
