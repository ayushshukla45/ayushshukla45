import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(__dirname, "config.json");
const DATA_DIR = path.join(__dirname, "data");
const OUTPUT_PATH = path.join(DATA_DIR, "github.json");

const QUERY = `
query ($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    login
    name
    followers {
      totalCount
    }
    pullRequests(first: 1) {
      totalCount
    }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      privacy: PUBLIC
      isFork: false
      orderBy: { field: UPDATED_AT, direction: DESC }
    ) {
      totalCount
      nodes {
        name
        stargazerCount
        forkCount
        primaryLanguage {
          name
          color
        }
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection(from: $from, to: $to) {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoryContributions
      restrictedContributionsCount
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            weekday
            contributionLevel
          }
        }
      }
    }
  }
}
`;

/**
 * Compute current and longest streaks from sorted contribution days.
 * @param {Array<{date: string, count: number}>} days
 */
function computeStreaks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longestLen = 0;
  let longestStart = null;
  let longestEnd = null;
  let runLen = 0;
  let runStart = null;
  let prevTime = null;

  for (const day of sorted) {
    const t = Date.parse(`${day.date}T00:00:00Z`);
    const consecutive = prevTime !== null && t - prevTime === 86400000;
    if (day.count > 0) {
      if (consecutive && runLen > 0) {
        runLen += 1;
      } else {
        runLen = 1;
        runStart = day.date;
      }
      if (runLen >= longestLen) {
        longestLen = runLen;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      runLen = 0;
      runStart = null;
    }
    prevTime = t;
  }

  const byDate = new Map(sorted.map((d) => [d.date, d.count]));
  const latestDay = sorted.at(-1)?.date ?? new Date().toISOString().slice(0, 10);
  let cursorTime = Date.parse(`${latestDay}T00:00:00Z`);
  if ((byDate.get(latestDay) ?? 0) === 0) {
    cursorTime -= 86400000;
  }

  let currentLen = 0;
  let currentEnd = null;
  let currentStart = null;
  while (true) {
    const key = new Date(cursorTime).toISOString().slice(0, 10);
    if ((byDate.get(key) ?? 0) > 0) {
      if (currentEnd === null) currentEnd = key;
      currentStart = key;
      currentLen += 1;
      cursorTime -= 86400000;
    } else {
      break;
    }
  }

  return {
    current: { length: currentLen, start: currentStart, end: currentEnd },
    longest: { length: longestLen, start: longestStart, end: longestEnd },
  };
}

/**
 * Aggregate repository language byte sizes across public owned non-fork repositories.
 * @param {Array<object>} repoNodes
 */
function aggregateLanguages(repoNodes) {
  const totals = new Map();
  for (const repo of repoNodes) {
    for (const edge of repo.languages?.edges ?? []) {
      const name = edge.node?.name;
      if (!name) continue;
      const existing = totals.get(name) ?? { name, color: edge.node.color || "#8B949E", bytes: 0 };
      existing.bytes += edge.size ?? 0;
      totals.set(name, existing);
    }
  }
  const all = [...totals.values()].sort((a, b) => b.bytes - a.bytes);
  const totalBytes = all.reduce((sum, item) => sum + item.bytes, 0);
  return all.map((item) => ({
    ...item,
    percent: totalBytes > 0 ? Number(((item.bytes / totalBytes) * 100).toFixed(2)) : 0,
  }));
}

async function main() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  const token = process.env.GITHUB_TOKEN?.trim();

  if (!token) {
    console.log("GITHUB_TOKEN is not set; skipping live GitHub fetch (cards will fall back to sample data if needed).");
    return;
  }

  const now = new Date();
  const from = new Date(now.getTime() - 365 * 86400000);

  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/vnd.github+json",
      "User-Agent": `${config.username}-profile-cards`,
    },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        login: config.username,
        from: from.toISOString(),
        to: now.toISOString(),
      },
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`GitHub GraphQL HTTP ${response.status}: ${body.slice(0, 500)}`);
  }

  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(payload.errors)}`);
  }
  const user = payload.data?.user;
  if (!user) {
    throw new Error(`GitHub user "${config.username}" not found or inaccessible.`);
  }

  const repos = user.repositories?.nodes ?? [];
  const contrib = user.contributionsCollection;
  const weeks = contrib.contributionCalendar?.weeks ?? [];
  const days = [];
  for (const week of weeks) {
    for (const day of week.contributionDays ?? []) {
      days.push({
        date: day.date,
        count: day.contributionCount,
        weekday: day.weekday,
        level: day.contributionLevel,
      });
    }
  }

  const stars = repos.reduce((sum, r) => sum + (r.stargazerCount ?? 0), 0);
  const forks = repos.reduce((sum, r) => sum + (r.forkCount ?? 0), 0);
  const languages = aggregateLanguages(repos);
  const streaks = computeStreaks(days);

  const output = {
    fetchedAt: now.toISOString(),
    username: user.login,
    sample: false,
    stats: {
      contributions: contrib.contributionCalendar?.totalContributions ?? 0,
      commits: contrib.totalCommitContributions ?? 0,
      privateContributions: contrib.restrictedContributionsCount ?? 0,
      repoCreations: contrib.totalRepositoryContributions ?? 0,
      prs: user.pullRequests?.totalCount ?? 0,
      issues: contrib.totalIssueContributions ?? 0,
      stars,
      repos: user.repositories?.totalCount ?? repos.length,
      forks,
      followers: user.followers?.totalCount ?? 0,
    },
    languages,
    streak: {
      totalContributions: contrib.contributionCalendar?.totalContributions ?? 0,
      current: streaks.current,
      longest: streaks.longest,
      range: {
        start: days[0]?.date ?? from.toISOString().slice(0, 10),
        end: days.at(-1)?.date ?? now.toISOString().slice(0, 10),
      },
      weeks: weeks.map((w) =>
        (w.contributionDays ?? []).map((d) => ({
          date: d.date,
          count: d.contributionCount,
          level: d.contributionLevel,
        }))
      ),
    },
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(
    `Saved GitHub data for ${user.login} to ${path.relative(ROOT, OUTPUT_PATH)} ` +
      `(${output.streak.totalContributions} contributions, ${output.stats.repos} repos, ${languages.length} languages).`
  );
}

main().catch((err) => {
  console.error(`ERROR in profile/fetch.mjs: ${err.message}`);
  process.exitCode = 1;
});
