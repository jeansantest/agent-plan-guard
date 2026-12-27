# Contributing

```sh
npm ci
npm run format
npm run typecheck
npm test
```

The only runtime dependency is Ajv, and it should stay that way. No test may call a network or a model.

To add a rule, add its id to `RuleId` in `src/types.ts`, its default severity in `src/check.ts`, its id in `schema/policy.schema.json`, and the function in `src/rules.ts`, with a positive and a negative test. Never put text from a mission in a finding: use `span`.

PRs are squashed and the title becomes the commit, so use [Conventional Commits](https://www.conventionalcommits.org).

## Releasing (maintainer)

release-please opens a release PR, and merging it publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers), with no stored token. One-time setup:

1. In the repository settings, allow GitHub Actions to create pull requests, and create the `npm` environment.
2. On npm, add the trusted publisher: this repository, workflow `release.yml`, environment `npm`. An unused configuration expires in 2 days, so do it right before the release. If npm asks for the package to exist first, publish the first version by hand with 2FA.
3. Set the repository variable `RELEASE_ENABLED` to `true`.

PRs opened with the default `GITHUB_TOKEN` do not trigger CI. If CI is a required check, close and reopen the release PR to run it.
