<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 OpenMasjid-Solutions -->

# Changelog

Release notes for OpenMasjid Companion, newest first. These ship **inside** the app — the
admin panel's account menu → **What's new** shows them with no internet needed.

**`## Unreleased`** is the working log on the `dev` branch and lists *every* change, in
plain language, as it lands. A release condenses it into a `## X.Y.Z` section carrying
only what a masjid would actually notice. A released section is never rewritten.

## Unreleased

- **The app now opens on prayer times for wherever you are.** A new first tab, **Near me**, finds
  the phone's town and shows the day's prayer times worked out for that spot, with a link to your
  masjid's own times. By default it follows exactly how your OpenMasjid Display calculates (method,
  Asr and any minutes you add to an Adhan), so near the masjid it agrees with your screens; a
  musalli can pick a different method or Asr on their own phone in Settings. With an older Display
  that does not share this yet, choose the method in the admin panel under *Advanced*.
- **Your masjid's own times are on the new My Masjid tab**, exactly as before, with your contact
  details underneath them. They are no longer in Settings.
- **At the masjid, Near me steps aside.** Within a mile of the masjid the Near me tab is hidden and
  the app shows My Masjid. The phone's position is compared on the phone and never sent anywhere.
  Needs OpenMasjid Display 0.73 or later, which shares the masjid's location.
- **Choose which tab the app opens on.** Settings → *Start on*: Near me (the default) or My Masjid.
- On the masjid's own wifi (no internet link) nothing changes: the masjid's times are still the
  first screen.
- **The app opens with no signal again.** Without a connection the first screen could wait for ever;
  it now shows your masjid's saved times. Updating the app no longer throws those saved times away,
  and an update that could not download completely is left for later instead of opening blank.
- **Reminders keep going when one phone's push service does not answer.** A single dead address
  could hold up every reminder and announcement until the app was restarted. Reminders also go out
  much faster when hundreds of phones have signed up.
- **A flood of fake sign-ups cannot hold up reminders.** Phones that have had a reminder before are
  always served first, sign-ups are limited per connection, and addresses that never answer are
  cleared out. It also means a whole hall can scan the poster at once without being turned away.
- **Security:** a reminder sign-up can no longer point this app at a device on your own network, and
  answers from other apps are limited in size and time.
- **Choosing a different timetable sticks,** even if the old one was still loading.
- **Announcements:** a one-off more than about a week ahead is sent on its date instead of showing
  "Nothing more to send", and a time that has already passed, or an empty message, is refused.
- **Alerts reach you.** "Prayer notifications failing" is raised once per problem, and an alert is
  tried again when OpenMasjidOS could not be reached.
- **Settings are easier to find your way around.** The admin panel now looks and works like
  OpenMasjidOS: a short list of sections (prayer times, announcements, appeals, poster, and Advanced
  for what you rarely need) instead of one long page, with shorter wording and light-mode text that
  is easier to read.
- **Choosing your timetable is easier to spot.** Each timetable now has a *Choose* button, and the
  one in use says *Selected*. The social and group links in *Contact details* are folded away until
  you use them, and the page says when everything is set up.
- **The admin panel is dark by default,** like the rest of OpenMasjidOS, and still follows your
  dashboard's look when you open it from there. On a phone the app's full name fits at the top, and
  the list of sections fades at its edge to show there is more to swipe to.
- **The admin panel is clearer.** When your sign-in times out it says so and gives you a
  button to sign in again. A timetable that has not been chosen is marked *Needed*, a failed setup
  check offers *Try again*, and "Who's using it" now says daily visits, which is what it counts.
- An appeal link on a public website whose name begins with "fc" or "fd" is accepted.
- **Choose your appeals with a switch.** *Donation appeals* now lists the appeals in your OpenMasjid
  Donations: turn on the ones people should see and put them in order with the arrows. No more
  copying links. Links you already saved move over by themselves, in the same order, and a new
  appeal is never shown until you turn it on. Needs an OpenMasjid Donations that shares its appeals;
  until you update it, your saved links keep working.
- **Donations knows which appeals this app shows.** It can say "Used by Companion" beside them and
  warn you before you hide or delete one. Needs an OpenMasjid Donations that supports it.
- **Appeals keep up with Donations.** Rename an appeal or change your web address and the app follows.
  If Donations is not shared over the internet yet, the page says so, and your choices appear by
  themselves once it is. An appeal on another Donations site can still be added by its link.
- **Appeal pictures you uploaded in Donations now show,** and when an appeal cannot take donations the
  page says why in plain words.
- **One tap back to OpenMasjidOS.** The account menu and the sign-in page link to your dashboard, and
  instructions such as *Settings → Remote access* now open that page, at the masjid or away from it.
- **Links open the exact page.** *Prayer timetable* links to your timetable in Display, and each
  appeal links to itself in Donations, with links to create one or finish payments when that is what
  is missing. OpenMasjidOS can open a section of this app the same way, or point at one appeal or
  your contact details. A link only opens a page; it never changes anything. These links need the
  OpenMasjidOS update that adds them.
- **Contact details from OpenMasjidOS, if you want them.** Once your masjid's profile is filled in
  there, *Contact details* can use its phone, email, address and website. It is off until you turn it
  on, and you pick which ones people see, because the app is public. Anything you already typed stays,
  and anything you left blank stays hidden.
- **A plain background in the admin panel,** matching OpenMasjidOS, which no longer has wallpapers.
  The sky behind your prayer times is unchanged, and a wallpaper can no longer cover it.
- **The admin page opens in your dashboard's colours straight away,** even from a bookmark, with no
  flash of dark or light first.
- **"Your prayer timetable needs attention" clears by itself** once you have fixed the problem in
  Display. It could stay on the page for up to a quarter of an hour.
- **A phone that has been offline for weeks no longer calls an old day "Today".** It shows the date
  the times are for and asks to be connected.
- **Reminders get a second try** when a phone's push service has a bad moment, tapping one opens this
  app and not another OpenMasjid app, and a phone that cannot check its reminder settings says so
  instead of showing them as off.
- **The admin panel has OpenMasjidOS's new layout.** A bar along the top goes straight to your dashboard
  and your other OpenMasjid apps, in the same tab, and icons down the side (along the bottom on a phone)
  open each page. A new *Overview* shows what still needs doing and how many phones have signed up. The
  app tabs need the OpenMasjidOS update that adds them.
- **Contact details, the poster and Advanced are now under *Settings*,** and *Reminders* has a page of its
  own. Everything you could do before is still there, and old links still work.
- **The panel asks before you leave** with contact details or an announcement you have not saved or sent.
  The app on people's phones looks and works exactly as before.
- **The admin panel has colour.** Each OpenMasjid app now has its own, and Companion's is coral: on
  buttons, the open page and the heading of every page. Prefer it quiet? Choose *Plain* in OpenMasjidOS
  and it looks as it did. The app on people's phones does not change.
- **A fuller *Overview*.** Daily visits for the last 30 days, today's prayer times, the announcements you
  sent last, the appeals people can see, and buttons for the things you do most. Announcements sent
  before this update are not listed.
- **Search from anywhere in the panel.** Press */* or Ctrl+K, or the search button at the top, to find a
  page, an announcement, an appeal or another OpenMasjid app. It can pass your search on to OpenMasjidOS.
- **Your masjid's name is in the middle of the top bar,** and the clock follows your OpenMasjidOS
  settings: hidden, 12 or 24 hour, and its time zone. Style and clock need the OpenMasjidOS update that
  adds them.
- The admin panel says when the app has no room for more phones to sign up, and gives clearer advice
  when it cannot read from Display or an appeal link is cut short.
- **The admin panel can open inside your OpenMasjidOS dashboard,** under one top bar, when you are on the
  masjid's network. Only the test reminder still needs your app's public address. Opened any other way, the
  panel looks as it always did.
  Needs the OpenMasjidOS update that adds it.
- **Switching apps in the dashboard keeps your place.** Companion rests completely while another app is
  showing, then comes back to the same page with what you were typing, and with anything new from Display
  or Donations.
- **The admin panel is easier to use on a phone.** The top bar says Companion, with a row under it that
  goes to your dashboard and your other apps. Buttons and links are big enough to tap, the names along
  the bottom are no longer cut short, and nothing hides behind them.
- **You are asked before losing an unsaved App name or appeal link,** as you already were for contact
  details and announcements.

## 0.3.0

Updating is all you need to do.

- **A security update.** The app now runs on Node.js 22.23.4, which fixes security problems in
  Node.js published on 21 October, and the web server and the tools the app is built with have
  had their own security updates. Nothing to do, and nothing you can see.
- **Opening the app from outside the masjid works first time.** Pressing **Open** in
  OpenMasjidOS from outside the building could show a blank page for a few minutes after the box
  restarted, or after you changed the app's address. Now you land in the admin panel straight
  away, signed in.
- **From outside the masjid, the admin panel opens only through your OpenMasjidOS dashboard.**
  This app's own password can no longer be tried from the internet, so nobody holding the QR code
  can guess at it, and your sign-in is kept to Companion's own address. From outside, press
  **Open** in your dashboard; inside the masjid the password works exactly as before.
- **The times refresh the moment someone opens the app.** If their phone can't reach the masjid,
  they still see the times saved on it, now with a line saying when they were saved — and the
  offline notice appears every time it should.
- **Dates are written out in full** — "Friday, September 11, 2026" — on the day you are looking
  at, on scheduled announcements and on the "last checked" lines.
- **Fixed: buttons could be hard to read** on the light theme with a gold or teal accent.
- **Easier with a keyboard or a screen reader.** The "What's new" window keeps you inside it and
  puts you back where you were when it closes, and a screen reader is told when the prayer
  changes.
- The Remote access step in the admin panel now says what is actually missing, instead of telling
  you the app can only be opened inside your building.

## 0.2.0

- **A screen that fails now says so.** If something goes wrong while the app is drawing a
  page, it shows a short message and a Reload button instead of going blank. Your prayer
  times are not affected by this — it is about the app, never your timetable.

Behind the scenes: unused code and one unused package removed, and the documentation brought
back in line with what the app actually does.

## 0.1.0

The first release. **OpenMasjid Companion puts your masjid in your congregation's pocket** —
put a QR code on the noticeboard, and anyone who scans it gets your prayer times on their phone
and can keep them there like an app, with no app store and nothing to sign up for.

### What it does

- **Your timetable, never a calculated one.** Today, this week and this month come straight from
  **OpenMasjid Display**, so the times on a phone are the times on your wall — including any
  Iqamah change you have scheduled, which is marked on the month view and shown in a different
  colour on the day it takes effect. This app never works out a prayer time of its own.
- **A countdown to the next Iqamah**, with Jumuʿah, the Hijri date, and a page that looks like
  the time of day — dark before Fajr, light by mid-morning, dark again after Maghrib. Swipe
  between days and months. It works with no signal, and says plainly when it last checked.
- **Prayer reminders on a musalli's phone.** They choose which prayers, and whether to be told at
  the adhan or a set number of minutes before the Iqamah. Jumuʿah has its own switch, and if you
  hold more than one they can pick which. It is per phone and off until somebody turns it on.
  **You are shown how many phones signed up and nothing else** — this app keeps no name, number
  or address for anybody who does, and reminders come from your own box with no outside service
  involved.
- **Announcements.** Type a notice — a funeral, a closure, a changed Iqamah — and it reaches every
  phone signed up, with your masjid's name on it. It asks you to confirm first, showing how many
  phones and quoting your words back, because it cannot be taken back. You can also set one to
  send itself: once on a date, every day, or on chosen days at a chosen time, on your masjid's
  own clock. Musallis have a separate switch for notices, so somebody who wants silence at prayer
  times can still hear from you.
- **A Qibla compass**, from the phone's own location — which never leaves it and is never stored.
- **Your appeals.** Paste the share link of any appeal from **OpenMasjid Donations** and it
  appears as a tile with its progress. Tapping **Donate** opens your Donations page to give; this
  app never handles money.
- **Your contact details** — phone, email, address, website and links to WhatsApp, Instagram,
  Facebook, X, YouTube or Telegram. Fill in as much or as little as you like; anything blank is
  simply not shown.
- **A page that walks people through installing it**, which is what the QR code points at. It
  knows which phone and browser is reading it, so it gives the steps that are actually true for
  that phone — including what to do when *Add to Home Screen* is missing from an iPhone's Share
  sheet, and what to do if the link was opened inside WhatsApp or Instagram, where it cannot work
  at all.
- **"Who's using it"** in the admin panel: how many phones opened your app in the last month,
  iPhone or Android, and how many opened it from their **home screen** rather than a browser —
  which is the number that tells you whether the poster is working. It counts phones, never
  people, keeps nothing about anybody, and forgets after 90 days.

### Before it can reach a phone

**Turn on Remote access in OpenMasjidOS and share this app.** A QR code pointing at an address
inside your building works for nobody outside it, so until that is done the app says so plainly
rather than printing a poster that cannot work. There is nothing to fill in at install; open it
and it walks you through the rest.
