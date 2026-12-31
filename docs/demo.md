# Acceptance walkthrough

1. Open a terminal at the prepared feature worktree. Run `npm run smoke`. Expect PASS. Run `npm run uat`. Use Firefox, Chrome or Edge to open http://127.0.0.1:5173. Use a fresh private browser session. The process needs free ports 5173 and 5050.
2. Register a fictional account with an example.test email and a new disposable password. Expect a Simulation mode notice. Open http://127.0.0.1:5050/api/health in another tab and expect HTTP 200 with db ok.
3. Click New project. Enter Acceptance Demo, choose Full-stack MERN, and use https://github.com/example/fixture on main as placeholder metadata. Leave Workspace root blank. Use client and server as frontend and backend roots. Set health to /api/health and the protected route to /api/auth/me. Choose Create project. No GitHub account is needed.
4. Under Environment add a fictional backend secret and a plain frontend VITE_ variable. Verify masking. Do not use real keys. Return to Overview and click Deploy now. Expect a simulation badge, labeled logs, and no open-site link. The dashboard live-ready count must stay zero.
5. Select Stop and confirm the simulated action. Verify Stopped, then Restart. Review the history. At phone width open and dismiss the menu with Escape. Sign out and confirm that the dashboard requires sign-in.
6. End the fixture with Ctrl+C. The temporary database is discarded. The automated smoke run separately verifies failed-parent retention and bounded recovery. It has no effect on the manual session.

Live GitHub import, Vijaycart, publication and real Docker checks require an approved separate validation setup. See the [operator checklist](ubuntu-worker.md).
