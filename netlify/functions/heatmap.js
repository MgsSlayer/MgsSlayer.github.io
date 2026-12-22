const GITHUB_USERNAME = "Mgsslayer";
const GITLAB_USERNAME = "buildatech-esio.oboho";
const YEARS = 2;
const DAYS = 365 * YEARS;

// GitHub caps each contributionsCollection at one year, so ask for back-to-back windows
function githubWindows() {
    const windows = [];
    for (let k = 0; k < YEARS; k++) {
        const to = new Date();
        to.setUTCDate(to.getUTCDate() - k * 365);
        const from = new Date(to);
        from.setUTCDate(from.getUTCDate() - 364);
        windows.push({
            from: `${from.toISOString().slice(0, 10)}T00:00:00Z`,
            to: `${to.toISOString().slice(0, 10)}T23:59:59Z`
        });
    }
    return windows;
}

async function fetchGithubCalendar() {
    const collections = githubWindows()
        .map((w, k) => `y${k}: contributionsCollection(from: "${w.from}", to: "${w.to}") { ...calendar }`)
        .join("\n");
    const query = `
        query($login: String!) {
            user(login: $login) {
                ${collections}
            }
        }
        fragment calendar on ContributionsCollection {
            contributionCalendar {
                weeks {
                    contributionDays {
                        date
                        contributionCount
                    }
                }
            }
        }
    `;

    const response = await fetch("https://api.github.com/graphql", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            "Authorization": `bearer ${process.env.GITHUB_TOKEN}`,
            "User-Agent": "portfolio-heatmap"
        },
        body: JSON.stringify({ query, variables: { login: GITHUB_USERNAME } })
    });

    if (!response.ok) {
        throw new Error(`GitHub API responded with ${response.status}`);
    }

    const json = await response.json();
    if (json.errors) {
        throw new Error(`GitHub API error: ${json.errors[0].message}`);
    }

    // max() so a boundary week reported by both windows never loses its count
    const counts = {};
    Object.values(json.data.user).forEach(collection => {
        collection.contributionCalendar.weeks.forEach(week => {
            week.contributionDays.forEach(day => {
                counts[day.date] = Math.max(counts[day.date] || 0, day.contributionCount);
            });
        });
    });
    return counts;
}

async function fetchGitlabCalendar() {
    const response = await fetch(`https://gitlab.com/users/${GITLAB_USERNAME}/calendar.json`, {
        headers: { "User-Agent": "portfolio-heatmap" }
    });

    if (!response.ok) {
        throw new Error(`GitLab API responded with ${response.status}`);
    }

    return response.json();
}

exports.handler = async function () {
    const [githubResult, gitlabResult] = await Promise.allSettled([
        fetchGithubCalendar(),
        fetchGitlabCalendar()
    ]);

    const githubCounts = githubResult.status === "fulfilled" ? githubResult.value : {};
    const gitlabCounts = gitlabResult.status === "fulfilled" ? gitlabResult.value : {};

    const days = [];
    const today = new Date();
    for (let i = DAYS - 1; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const date = d.toISOString().slice(0, 10);
        days.push({
            date,
            github: githubCounts[date] || 0,
            gitlab: gitlabCounts[date] || 0
        });
    }

    return {
        statusCode: 200,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600"
        },
        body: JSON.stringify({
            days,
            errors: {
                github: githubResult.status === "rejected" ? githubResult.reason.message : null,
                gitlab: gitlabResult.status === "rejected" ? gitlabResult.reason.message : null
            }
        })
    };
};
