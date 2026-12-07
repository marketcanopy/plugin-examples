# Market Canopy plugin examples

Working plugins for [Market Canopy](https://marketcanopy.com), each with tests, and the small toolkit that checks and packs them. Copy one, change it, and add it to your organization.

The full guide is at **[marketcanopy.com/developers/plugins](https://marketcanopy.com/developers/plugins)**.

| Plugin | What it shows | Server |
| --- | --- | --- |
| [`meeting-follow-up`](plugins/meeting-follow-up) | A skills-only plugin: a procedure, a reference file and evaluations. Nothing to host. | None |
| [`business-days`](plugins/business-days) | A server with read-only tools and no sign-in, plus the skill that tells Canopy when to use it. | [`servers/business-days`](servers/business-days/src) |
| [`task-board`](plugins/task-board) | Tools that write and delete, how their annotations set what Canopy asks before running, and a `toolPolicy` that tightens one. | [`servers/task-board`](servers/task-board/src) |

## What a plugin is

A plugin is a folder in the [Agent Plugins 1.0](https://agent-plugins.org) layout:

```
my-plugin/
  plugin.json                          name, version, description
  skills/<skill-name>/SKILL.md         procedures Canopy follows (optional)
  mcp.json                             remote MCP servers it connects to (optional)
  com.marketcanopy/contributions.json  how it is listed, who signs in, stricter tool modes
```

A plugin brings at least one skill or one server. Market Canopy reads the folder as text files: nothing in it is installed or run.

## Quick start

Node 22 or later.

```sh
git clone https://github.com/marketcanopy/plugin-examples
cd plugin-examples
npm install
npm run check          # typecheck, tests, and validate every plugin
```

Make your own:

```sh
npm run new -- plugins/my-plugin        # scaffold plugin.json, a skill and contributions.json
npm run validate -- plugins/my-plugin   # the checks Market Canopy runs on import
npm run pack -- plugins/my-plugin       # writes dist/my-plugin-<version>.json
```

Run a server locally and check it the way the review will:

```sh
npm run start:business-days             # http://localhost:3000/mcp
npm run validate -- plugins/business-days --live --server calendar=http://localhost:3000/mcp
```

`--live` connects to each server, lists its tools, checks that every tool sets `readOnlyHint`, `destructiveHint` and `openWorldHint`, and prints how Canopy will run each one. For a server that needs a sign-in, pass `--token <server>=<token>`.

## Add a plugin to Market Canopy

**Just for you, to try it.** In Canopy, open **Customize › Plugins › Add › Import a package** and pick the `dist/<name>-<version>.json` file from `npm run pack`. Review what it adds, then **Import**.

**For your organization, or for everyone.** Push the plugin folder to GitHub (or publish it to npm). Open [app.marketcanopy.com/developers/plugins](https://app.marketcanopy.com/developers/plugins) and click **New plugin**, choose **GitHub repository**, and enter the owner, repository, the path to the plugin folder (for example `plugins/business-days`) and a ref. Market Canopy fetches it now and every day. Open **Revisions**, click **Submit** on the revision and pick its visibility. Once the review approves it, open the submission and click **Publish** (or **Publish and install here**). It then shows under **Browse** in Customize › Plugins, where an administrator installs it.

## Deploy a server

The servers are plain Node HTTP servers speaking MCP over streamable HTTP at `POST /mcp`, stateless, with `GET /health` for your load balancer. The `Dockerfile` builds either one:

```sh
docker build --build-arg SERVER=business-days -t business-days .
docker run -p 3000:3000 business-days
```

Host it on any HTTPS address, then put that address in the plugin's `mcp.json`. Market Canopy only connects to `https` servers on public addresses.

Both example servers are running, so the plugins here work as they are:

- `https://plugin-business-days.grayfield-909aac3b.westus.azurecontainerapps.io/mcp`
- `https://plugin-task-board.grayfield-909aac3b.westus.azurecontainerapps.io/mcp`

When you copy one of them, point its `mcp.json` at your own server. They scale to zero when idle, so the first call after a quiet spell takes a few seconds.

The task board keeps its tasks in memory and has no sign-in, so everyone who reaches it shares one board. It is there to show tool annotations; a real server keeps data in a database and signs people in with OAuth 2.1, so each person sees only their own.

## Tests

```sh
npm test
```

- `test/validator.test.ts`: the package checks, including what they refuse.
- `test/packages.test.ts`: every example passes, every evaluation passes, and every tool a package or skill names exists on its server with all three annotations.
- `test/business-days.test.ts`, `test/task-board.test.ts`: the servers' logic, and their tools called over real HTTP.

CI runs the typecheck, the tests, `validate` and `pack` on every pull request, and keeps the packed files as a build artifact.

## License

MIT
