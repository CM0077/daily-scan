# Online dashboard deployment
The dashboard is a static snapshot, not a live quote feed. The scanner workflow exports site/index.html and site/snapshot.json after the session.
1. Run the screener workflow on professional-upgrade and wait for its closing job.
2. Confirm the site folder was committed to that branch.
3. For GitHub Pages branch publishing, copy the generated site files into a docs folder on professional-upgrade (or use a separate publishing branch).
4. In repository Settings > Pages, select Deploy from a branch and select the publishing branch and folder.
5. Verify the published URL and timestamps. Publishing may make signal history publicly accessible.
Do not merge main until market-hours validation is complete. GitHub Actions scheduled workflows run on the default branch only.
