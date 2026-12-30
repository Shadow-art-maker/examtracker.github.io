# FormTrack — Govt Exam Last Date Finder

A lightweight web app where you can paste a government job portal (such as **Rojgar Result**, **Sarkari Result**, or **FreeJobAlert**), pick any date, and instantly see which exam forms are **open on or after that date** so students don't miss deadlines.

## Features
- **Live Website Scanner (`server.py`)**: Zero-dependency Python 3 backend that fetches the portal homepage, prioritizes Latest Jobs / Online Form links, inspects detail pages concurrently, and extracts `Start Date`, `Last Date`, `Fee Last Date`, and `Total Posts`.
- **Target Date Finder**:
  - **Open Till Date**: Last Date ≥ selected date
  - **Closing On Date**: Last Date = selected date
  - **After Date**: Upcoming forms closing strictly after the selected date
  - **On / Before**: Forms closing on or before the selected date
  - Quick jump buttons (`Today`, `Tomorrow`, `+3d`, `+7d`, `+15d`, `Month End`)
- **Paste Page Text / HTML Mode**: Works offline or if a portal blocks automated fetching—just copy listings or HTML and click **Extract Forms & Dates**.
- **Student Utilities**: Search, category filter pills, urgency badges (`Last Day!`, `2 days left`), Bookmarks (`localStorage`), **Export CSV**, and **`.ics` Calendar Reminders** (with a 2-day alert).
- **Dark Mode** and responsive Card/Table views.

## How to Run (Recommended — Enables Live Scanning)
```powershell
cd c:\Users\bdhim\Personal\PL\govt-exam-tracker
python server.py
```
Then open **http://localhost:8765** in your browser.

> You can also open `index.html` directly without Python to use Sample Data, Manual Entry, and the **Paste Page Text / HTML** extractor.

## Note
Always verify final dates and eligibility on the conducting board's official notification before submitting an application.
