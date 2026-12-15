# momentum-admin

Admin console for the MOMENTUM app: https://nshettyy21-stack.github.io/momentum-admin/

- **Insights:** a funnel from sign-up to Plus, daily, weekly and monthly active users, stickiness, a 30-day active-users chart, weekly retention by sign-up week, and the longest streaks.
- **Overview:** users, active today, Plus members, points outstanding, rewards claimed, tasks and doses today, and a 14-day chart.
- **Users:** search, filter, sort and export CSV. Each user has:
  - overview with a 28-day activity map
  - timeline of everything they did (sign-up, points, rewards, skipped doses, badges, admin changes)
  - private notes and tags (e.g. `vip`, `needs-help`), with a tag filter in the Users list
  - points history
  - tasks
  - medicines
  - daily log
  - rewards
  - wardrobe
  - settings and caregiver
  - admin changes
  - raw data
- **Edit:** add or remove points, change plan, edit profile, edit or remove tasks, pause or remove medicines, edit raw data, delete a user's data. The user's app picks up changes the next time it opens.
- **Activity / Rewards claimed / Medicine adherence:** views across all users.
- **Announcements:** send a banner to everyone's app, or only Basic or Plus members, and end it when it is no longer needed.
- **Phone notifications:** Setup has step-by-step instructions and a **Copy function code** button for the `momentum-push` Supabase function (`setup/momentum-push.ts`), plus how many phones have notifications on.
- **Test users:** Setup → **Add 10 test users** creates realistic pretend people (marked TEST, @example.com, can't log in) so every page has something to show. **Remove test users** deletes only them. You can also hide them from every page.
- **Support:** a live inbox of tickets people open in the app (Account → Help & support):
  - a badge and sound for new messages, and optional desktop alerts
  - quick replies, "mark solved", and who handled or solved each ticket
  - solved chats are closed for good: read only, and the database refuses new messages or reopening; the person starts a new chat instead
  - **Export JSON** on a ticket, or for the whole (filtered) inbox: tickets, every message and the support history, for your records; each export is logged
  - replying sends the person a phone notification straight away; if it can't, the terminal says why
  - "Priya is typing…" while they write, and desktop alerts for new messages even when the console tab is in the background (allow 🔔 Desktop alerts once)
- **Offers & invites:** publish limited-time offers (what they get, partner, points, ₹ value, how many, start and end date, Plus only) that show at the top of everyone's Rewards page with a countdown, and end them early. Shows how many are left and how many were claimed. Below it, every invite: who invited whom, the code, and whether the bonus was paid (or how many active days the friend has so far). Needs Points & rewards: View to see, Edit to publish.
- **Support screenshots:** pictures people attach in a chat show in the ticket (private links that last an hour) and are included by path in Export JSON.
- **Roles:** build your own roles. Each of 8 areas is set to No access, View or Edit: support tickets, users, health data, points & rewards, announcements, app settings, admin team, and admin log.
  - The database enforces every role.
  - Nobody can grant more than they have, change their own access, or change an owner.
  - People who can only *view* users see masked emails and phone numbers. **Reveal** shows them and is logged.
  - Without health access, medicines and doses are hidden.
- **Approvals (two-person rule):** these need a second person to approve, on the **Approvals** page (with a badge):
  - point changes over 1,000
  - deleting someone's data
  - marking payouts as paid

  Nobody can approve their own request. Owners can act directly.
- **Admin team:** add people as **Admin** (full access) or **Support agent** (Support inbox only), change roles, pause or remove them. The database enforces the roles through row-level security. For each person the page shows tickets solved, replies, changes to users, logins and last active, plus a team activity feed. Logins, role changes and solved tickets go into the admin log.
- **Settings → Festival mode:** pick Christmas, Diwali, Holi, New Year, Halloween or Makar Sankranti for everyone. It fills in the festival day and an end date; Diwali and Holi move every year, so check those. You also get a moving-effect switch, a preview link, and a one-tap greeting (banner plus phones). In the terminal: `season diwali` or `season off`.
- **Points safety:** money in and out this month, red flags for each person, photo proof (remove points if a photo doesn't show it), the payouts to send (only server-checked claims appear here) and blocked attempts. Admin point changes also go into the verified ledger.
- **Settings → Points rules:** monthly payout cap (% of plan price, 50% by default), the most points a day, and the share of tasks that get a photo spot check.
- **Admin log:** every change, with who made it, when, the user and the details.
- **Terminal:** type `help` in the command bar, e.g. `open priya`, `points priya@x.com +100 bonus`, `plan priya@x.com plus`, `stats`, `tag priya@x.com vip`, `announce New feature today!`. Press **Ctrl+K** or **/** to jump to the command bar.

**One-time setup for editing:** open **Setup** in the console, copy the SQL, and run it in Supabase → SQL Editor. Viewing works without it. If you ran an earlier version of the SQL, run it again. It adds the support, admin team and settings tables, and is safe to re-run.

Admin access is controlled in Supabase by `is_momentum_admin()`. Whoever it allowed before the team SQL stays the built-in owner (`momentum_is_owner()`), and the Admin team list adds more people. `momentum_my_role()` returns `admin`, `support` or nothing.
