#!/usr/bin/env bash
# Reads a run's jobs (GitHub's API, one or more pages) on stdin and prints a line for each that failed
# or got no machine. GitHub calls the latter `cancelled`, without a step; it is why the jobs that
# need its files fail.
set -euo pipefail
jq -r '.jobs[]
  | if .conclusion == "cancelled" and (.steps | length) == 0 then
      "- **\(.name)** → got no GitHub machine in attempt \(.run_attempt), so none of its steps ran"
    elif .conclusion == "failure" then
      "- **\(.name)** → step: " + ([.steps[] | select(.conclusion == "failure") | .name] | join(", "))
    else empty end'
