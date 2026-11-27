# Contributing to Persim PM

Thank you for your interest in contributing to **Persim PM**!

## Development Workflow

1. Fork the repository and create a feature branch from `main`.
2. Ensure Node.js `>= 24` is active (`nvm use`).
3. Run checks before opening a PR:
   ```bash
   npm run typecheck
   npm test
   ```
4. Keep PRs focused, include regression tests for bug fixes, and avoid committing local databases, `.env` files, or private assets.

## Design & UX Principles

- **Never interrupt ongoing work**: preserve unsaved drafts across navigation and keep long-running jobs collapsible.
- **Easy for frequent actions, safe for destructive ones**: one-click copy/preview; explicit confirmation for actions that lose data or change public visibility.
- **Self-explanatory UI**: show concrete counts and exact scopes instead of opaque scores.
