---
title: Cloud Regions JSON Dataset
description: Reference JSON dataset of 42 AWS, Google Cloud, and Azure regions with region codes, cities, countries, availability zones, and coordinates.
category: reference
tags:
  - cloud
  - aws
  - gcp
  - azure
  - infrastructure
  - devops
  - regions
records: 42
fields:
  - name: provider
    type: string
    description: Cloud provider identifier (AWS, GCP, or Azure)
  - name: code
    type: string
    description: Official CLI, SDK, and Terraform region code
  - name: name
    type: string
    description: Official provider display name for the region
  - name: city
    type: string
    description: Metro area or data center city location
  - name: country
    type: string
    description: ISO 3166-1 alpha-2 two-letter country code
  - name: continent
    type: string
    description: Geographic macro-region (North America, Europe, Asia Pacific, South America)
  - name: availability_zones
    type: number
    description: Number of isolated availability zones in the region
  - name: latitude
    type: number
    description: Approximate geographic latitude in decimal degrees
  - name: longitude
    type: number
    description: Approximate geographic longitude in decimal degrees
fileSize: 11.1 KB
lastUpdated: 2026-12-17
source: AWS, Google Cloud, and Microsoft Azure region catalogs
license: public-domain
---

# Cloud Regions JSON Dataset

A unified multi-cloud reference of **42 major regions across AWS (14), Google Cloud (14), and Microsoft Azure (14)**. Every record includes the exact SDK/Terraform region code, metro city, ISO country code, continent, availability zone count, and approximate coordinates for latency routing and map visualizations.

## Quick Stats

- **42 cloud regions** balanced across AWS, GCP, and Azure
- **11.1 KB** clean RFC 8259 JSON
- **Geo-ready coordinates** — includes `latitude` and `longitude` for nearest-region distance calculations

## Access & Tools

- [Download Raw JSON](/datasets/cloud-regions.json)
- [Explore in JSON Tree Viewer](/json-tree)
- [Query with JSONPath Evaluator](/json-path)
- [Filter with jq Playground](/jq-playground)
- [Convert JSON to YAML](/json-to-yaml)

## Sample Record

```json
{
  "regions": [
    {
      "provider": "AWS",
      "code": "us-east-1",
      "name": "US East (N. Virginia)",
      "city": "Ashburn, Virginia",
      "country": "US",
      "continent": "North America",
      "availability_zones": 6,
      "latitude": 39.0438,
      "longitude": -77.4874
    }
  ]
}
```

## Example Usage

### Group EU Data-Residency Regions by Provider (JavaScript)

```javascript
const response = await fetch('https://jsonlint.com/datasets/cloud-regions.json');
const { regions } = await response.json();

const europeanRegions = regions
  .filter((r) => r.continent === 'Europe')
  .reduce((acc, region) => {
    (acc[region.provider] ??= []).push(region.code);
    return acc;
  }, {});

console.log(europeanRegions);
// { AWS: ['eu-west-1', ...], GCP: ['europe-west1', ...], Azure: ['northeurope', ...] }
```

### Useful JSONPath Expressions

- `$.regions[?(@.provider=="AWS")].code` — All AWS region codes for Terraform variables
- `$.regions[?(@.continent=="Europe")]` — Filter European regions for GDPR data residency
- `$.regions[?(@.availability_zones>=4)]` — Find regions with 4 or more availability zones
- `$.regions[?(@.country=="DE")]` — Compare AWS, GCP, and Azure options in Germany

## Common Use Cases

- **Multi-cloud region pickers** — Let customers select deployment regions in SaaS onboarding flows
- **Terraform & CI matrix generation** — Validate region codes before running infrastructure pipelines
- **Nearest-region latency demos** — Compute Haversine distances from user coordinates to cloud data centers
- **Data-residency compliance** — Filter allowed countries and continents for EU, UK, US, or APAC workloads

## Related Datasets & Tools

- [World Timezones Dataset](/datasets/timezones) — Coordinate maintenance windows across global regions
- [Countries Dataset](/datasets/countries) — Full country metadata matching the ISO `country` codes
- [Cron Expressions Dataset](/datasets/cron-expressions) — Schedule regional backups and health checks
- [JSON Schema Validator](/json-schema) — Enforce allowed region codes in deployment manifests
