# Job Apply Helper

Photo & Signature maker + auto-updating Upcoming Jobs (West Bengal & SSC).

## Files
| File | What it is |
|---|---|
| `index.html` | The whole website |
| `jobs-auto.json` | Notices & news collected automatically (do not edit by hand) |
| `scripts/scrape.mjs` | Reads the official websites + Google News, writes `jobs-auto.json` |
| `.github/workflows/update-jobs.yml` | Runs the scraper 3 times a day (07:00, 13:00, 19:00 IST) |
| `jobs-template.csv` | Optional Google Sheet template for hand-picked job cards |

## Put it online (one time, ~10 minutes)
1. Create a free account at https://github.com and click **New repository**
   - Name: `Portal` · choose **Public** · click **Create repository**
2. Upload the files — either drag & drop all files/folders on the repo page (**Add file → Upload files**),
   or from this folder run:
   ```
   git init -b main
   git add .
   git commit -m "Job Apply Helper"
   git remote add origin https://github.com/Shuvradeep-Datta/Portal.git
   git push -u origin main
   ```
   > Drag & drop may skip the hidden `.github` folder. If so, create the file
   > `.github/workflows/update-jobs.yml` on GitHub (**Add file → Create new file**) and paste its content.
3. **Settings → Pages** → Source: *Deploy from a branch* → Branch: `main` / root → **Save**.
   Your site: `https://shuvradeep-datta.github.io/Portal/`
4. **Settings → Actions → General → Workflow permissions** → choose **Read and write permissions** → Save.
5. **Actions** tab → *Update jobs automatically* → **Run workflow** once to test.

From now on GitHub updates `jobs-auto.json` by itself, and the site shows the new notices.

## What updates by itself
- 🏛 **From Official Websites** — WBPSC, WBPRB (WB Police), WBSSC, Calcutta High Court notices, with
  categories (Recruitment / Admit Card / Result / Answer Key / Interview) and **NEW** tags.
- 🔴 **Latest Job News** — WB & SSC headlines from Google News (SSC's own website can't be read
  automatically because it is a JavaScript app, so SSC comes through news).
- Job card status & "days left" countdown.

## Good to know
- If a government website changes its design or is down, that source is skipped and the old data is kept.
  The Actions log shows ✔ / ✖ per website.
- GitHub pauses scheduled workflows in a repo with no activity for 60 days — if updates stop,
  open the **Actions** tab and click **Enable workflow**.
- Add more websites in `SOURCES` at the top of `scripts/scrape.mjs`.
- Always confirm dates on the official website before applying.
