---
title: Cron Expressions JSON Dataset
description: Reference JSON dataset of 32 standard 5-field cron schedule expressions with human-readable descriptions, DevOps use cases, and annual run counts.
category: configuration
tags:
  - cron
  - scheduling
  - devops
  - ci-cd
  - github-actions
  - kubernetes
  - automation
records: 32
fields:
  - name: name
    type: string
    description: Short descriptive label for the schedule
  - name: expression
    type: string
    description: Standard 5-field POSIX/Vixie cron expression (minute hour dom month dow)
  - name: category
    type: string
    description: Frequency bucket (Minutes, Hourly, Daily, Business Hours, Weekly, Monthly, Yearly)
  - name: human_readable
    type: string
    description: Plain-English explanation of when the job triggers
  - name: common_use_case
    type: string
    description: Typical backend, ETL, CI/CD, or infrastructure task using this schedule
  - name: runs_per_year
    type: number
    description: Approximate number of executions per 365-day year
fileSize: 9.4 KB
lastUpdated: 2026-12-17
source: POSIX crontab specification & DevOps scheduling conventions
license: public-domain
---

# Cron Expressions JSON Dataset

A practical collection of **32 standard 5-field cron schedules** compatible with Linux `crontab`, GitHub Actions `schedule`, Kubernetes `CronJob`, Cloudflare Cron Triggers, and AWS EventBridge (5-field equivalents). Includes plain-English explanations, common DevOps use cases, and annual execution counts for cost estimation.

## Quick Stats

- **32 verified 5-field cron schedules** from every minute to once a year
- **9.4 KB** valid RFC 8259 JSON
- **Execution volume included** — `runs_per_year` makes serverless invocation and CI minute estimates trivial

## Cron Field Reference

Every `expression` in this dataset uses standard 5-field UTC syntax:

| Position | Field | Allowed Values | Special Characters |
|---|---|---|---|
| 1 | Minute | `0-59` | `* , - /` |
| 2 | Hour | `0-23` | `* , - /` |
| 3 | Day of Month | `1-31` | `* , - /` |
| 4 | Month | `1-12` | `* , - /` |
| 5 | Day of Week | `0-6` (`0` = Sunday) | `* , - /` |

## Access & Tools

- [Download Raw JSON](/datasets/cron-expressions.json)
- [Explore in JSON Tree Viewer](/json-tree)
- [Query with JSONPath Evaluator](/json-path)
- [Filter with jq Playground](/jq-playground)
- [Convert JSON to YAML](/json-to-yaml)

## Sample Record

```json
{
  "expressions": [
    {
      "name": "Every 15 Minutes During Business Hours",
      "expression": "*/15 9-17 * * 1-5",
      "category": "Business Hours",
      "human_readable": "Runs every 15 minutes from 09:00 through 17:45 on weekdays.",
      "common_use_case": "Support ticket SLA monitoring and trading-hours data ingestion.",
      "runs_per_year": 9360
    }
  ]
}
```

## Example Usage

### Estimate Annual Serverless Cron Cost (JavaScript)

```javascript
const response = await fetch('https://jsonlint.com/datasets/cron-expressions.json');
const { expressions } = await response.json();

const costPerMillionRuns = 0.2;
const estimates = expressions
  .filter((item) => item.category === 'Minutes' || item.category === 'Hourly')
  .map((item) => ({
    name: item.name,
    expression: item.expression,
    annualCostUsd: Number(((item.runs_per_year / 1_000_000) * costPerMillionRuns).toFixed(4)),
  }));

console.table(estimates);
```

### Useful JSONPath Expressions

- `$.expressions[?(@.category=="Business Hours")]` — Schedules restricted to weekday working hours
- `$.expressions[?(@.runs_per_year<=365)].expression` — Daily or less frequent maintenance schedules
- `$.expressions[?(@.category=="Weekly")].name` — Weekly backup and audit presets

## Common Use Cases

- **Job scheduler presets** — Offer safe one-click schedule templates in SaaS automation builders instead of raw cron textboxes
- **GitHub Actions & Kubernetes manifests** — Copy tested UTC cron strings into workflow YAML files
- **Invocation budgeting** — Compare `runs_per_year` across `*/5 * * * *` (105,120 runs) vs `0 * * * *` (8,760 runs) before deploying serverless triggers
- **Cron parser unit tests** — Use the 32 schedules as golden test cases for custom cron libraries

## Related Datasets & Guides

- [Cloud Regions Dataset](/datasets/cloud-regions) — Choose deployment regions for scheduled workers
- [World Timezones Dataset](/datasets/timezones) — Translate UTC cron triggers to local office hours
- [Regex Patterns Dataset](/datasets/regex-patterns) — Input validation patterns for developer forms
- [Validating JSON Schema & OpenAPI in CI/CD](/validating-json-schema-openapi-ci-cd) — Automate scheduled and PR-time validation checks in GitHub Actions
