<p align="center">
  <a href="https://studenthub.cuisb.workers.dev/">
    <img src="https://studenthub.cuisb.workers.dev/og-image.png" alt="StudentHub — Your campus, organized. COMSATS University Islamabad" width="100%">
  </a>
</p>

# StudentHub

Your whole campus day in one place — timetable, deadlines, tasks, past papers, notes and GPA for COMSATS University Islamabad students, built phone-first.

**Try it:** [studenthub.cuisb.workers.dev](https://studenthub.cuisb.workers.dev/) — no install needed, or add it to your home screen as an app.

<p align="center">
  <img src="docs/images/01-home.svg" alt="StudentHub home — your whole campus day, one place" width="200">
  <img src="docs/images/02-calendar.svg" alt="StudentHub calendar — classes and deadlines, side by side" width="200">
  <img src="docs/images/03-papers.svg" alt="StudentHub past papers — one tap away" width="200">
  <img src="docs/images/04-gpa.svg" alt="StudentHub GPA — GPA and target, always clear" width="200">
</p>

## Features

- **Calendar & deadlines** — your section timetable, class changes, exams and assignment/quiz deadlines in one view, with what's on now and next.
- **Tasks & study plans** — personal task lists with tags and due dates, plus study plans that spread topics across the days before an exam.
- **Past papers** — previous quizzes, mids and finals organised by course, readable right in the app.
- **Notes** *(new)* — course material by subject: slides, notes and resources in one place, next to your papers.
- **GPA, target & attendance** — marks per course, SGPA/CGPA, the grades you need for your target, and attendance tracking.
- **Offline-first PWA** — installs to your home screen and keeps working without a connection; changes sync when you're back online.
- **MCP for your AI assistant** — connect an AI assistant to read your schedule and deadlines and manage tasks, plans and marks for you.

## Tech stack

React + TypeScript + Vite on the front end; Cloudflare Workers (Hono) with D1, KV and object storage for course files on the back end. One Worker serves the app, the API and the MCP endpoint.

## Run locally

```bash
npm install
npm run dev
```

## Star

If StudentHub makes your semester a little easier, [star this repo](https://github.com/sohayelmahmud/StudentHub_CUISB) — it helps other students find it.
