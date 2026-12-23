# ReadyShelf data

Public data for the ReadyShelf app. The app's source code lives elsewhere.

- `data/regions.json` – official preparedness links per country, checklists, changelog. The app downloads this.
- `data/suggestions.json`, `data/source-state.json` – written by the weekly link check for the admin to review.
- `privacy.html` – the app's privacy policy.
- `terms.html` – the app's terms of service.
- `scripts/check-sources.mjs` – the link check (`node scripts/check-sources.mjs`), run weekly by GitHub Actions.

Served by GitHub Pages from the `main` branch, root folder. Edits are made with the admin page kept in the app's repository.
