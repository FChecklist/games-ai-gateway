// INSTRUCTION CARD TEXT for every Tambola action: the four things the generator cannot work out by itself.
//   why        one sentence: the point of the step, for the organizer
//   when_note  when to use it and what must be true first
//   cannot     what this step cannot do (game-specific limits; roles and "the AI never pays" are added by the generator)
//   can        what it can do and what it gives back
// Fixed words only, plain English, money in "Rs", "the system" never "we". The build fails if any action lacks any of these (tools/build.mjs).
export const cards = {
  check_key: {
    why: "So you know whose key this is and what it may do, before you promise the organizer anything.",
    when_note: "Always the first call of a conversation, and again whenever a call says the key was not accepted.",
    cannot: ["Cannot show the key itself.", "Cannot tell you anything about other keys."],
    can: ["Says if the key is an organizer key, the game's limited AI key or a Host key.", "Says what the key may do and lists the next steps."],
  },
  list_games: {
    why: "So the organizer can pick the right game by its name and start time, and you get the game id.",
    when_note: "When the organizer talks about an existing game, or you do not yet know the game id.",
    cannot: ["Cannot show guests' names, numbers or e-mails.", "A Host sees only published games, never drafts."],
    can: ["Lists the recent games with start time and number of guests.", "Gives the game id needed by every other step."],
  },
  team_overview: {
    why: "So the organizer can see how many Hosts and Co-hosts they have and who still has to finish set-up.",
    when_note: "Before a live game, when the organizer asks who will run it.",
    cannot: ["Cannot show names, e-mails or mobile numbers.", "Cannot add Hosts: the organizer does that in the console."],
    can: ["Shows counts of Hosts and Co-hosts.", "Shows whether each Host finished set-up, with the member id used by retire_team_member."],
  },
  plan_start_time: {
    why: "So the start date and time is right before a game is made: it must be allowed and the organizer should see it in Indian time.",
    when_note: "Before create_game or change_settings, whenever the organizer gives a date or time.",
    cannot: ["Changes nothing and saves nothing.", "Cannot book a time that is in the past or too far ahead."],
    can: ["Says if the time is allowed.", "Shows it in Indian time so you can read it back to the organizer."],
  },
  create_game: {
    why: "So the organizer has a free draft to look at and change before anything is paid or published.",
    when_note: "When there is no game yet, or after a game was cancelled or did not start. The start time must be allowed (see plan_start_time).",
    cannot: ["Cannot publish, pay or invite anyone.", "Cannot take names, numbers or e-mails: there is no field for them.", "Refused when the organizer already has the most drafts allowed."],
    can: ["Makes a free draft that nobody can see.", "Sets name, start time, size, calling speed, tickets and rounds.", "Gives the game id for every next step."],
  },
  game_status: {
    why: "So you and the organizer both see the same truth about the game before deciding what to do next.",
    when_note: "At any time. Safe. Call it again after anything changes, and whenever you are unsure.",
    cannot: ["Cannot change anything.", "Never shows guests' names, numbers or e-mails."],
    can: ["Shows everything saved about the game, its state and the price.", "Lists the steps that are possible right now."],
  },
  change_settings: {
    why: "So the organizer can fix the name, time, size, speed, tickets, rounds and prizes until the game starts.",
    when_note: "While the game is a draft, waiting for payment or scheduled, never once it is running.",
    cannot: ["Cannot change a game that has started.", "Cannot take links or personal data in any field.", "The prize list REPLACES the old one: send every prize every time."],
    can: ["Changes name, start time, size, speed, tickets and rounds.", "Sets the whole prize list.", "Shows the saved game back so you can read it out."],
  },
  set_guest_invites: {
    why: "So the organizer decides whether guests may invite others, how many, and which kinds of guests.",
    when_note: "Before the game starts; usually after the basic settings are done.",
    cannot: ["Cannot send invitations itself.", "Cannot take names or e-mails of anyone to invite."],
    can: ["Switches invitations on or off.", "Sets how many people each guest may invite and which kinds of guests."],
  },
  create_payment_link: {
    why: "So a person (for example the finance team) can pay for the game on the payment page. The AI never pays.",
    when_note: "When the draft is final and the organizer clearly wants to pay. Ask first: a new link cancels the earlier one.",
    cannot: ["Cannot pay, and cannot take any card or bank detail.", "Cannot send the link to anyone: the organizer sends it.", "Cannot open the link: a person opens it and pays."],
    can: ["Makes ONE payment link for the game.", "Gives the price so you can tell the organizer."],
  },
  share_payment_link: {
    why: "So the organizer has a ready message with the game name, price and link to copy and send themself.",
    when_note: "After create_payment_link, while the game is waiting for payment.",
    cannot: ["Cannot send the message: the system sends nothing.", "Cannot pay."],
    can: ["Writes a ready message the organizer can copy."],
  },
  payment_status: {
    why: "So you can tell the organizer if the game has been paid, without asking them to look.",
    when_note: "After the payment link was shared, and whenever the organizer asks if it is paid.",
    cannot: ["Cannot pay or mark anything as paid.", "Cannot show card or bank details."],
    can: ["Says if the game is paid, or the link is open, expired or being confirmed."],
  },
  cancel_game_preview: {
    why: "So the organizer knows exactly what cancelling would do before it is done.",
    when_note: "Always before cancel_game; also when the organizer only wonders what would happen.",
    cannot: ["Changes nothing.", "Cannot cancel.", "Cannot refund: a paid game becomes credit, there are no refunds."],
    can: ["Says if the game can be cancelled.", "Says what happens to any payment and how much credit it leaves."],
  },
  cancel_game: {
    why: "So the organizer can stop a game that has not started. This cannot be undone.",
    when_note: "Only when the organizer clearly asked, after cancel_game_preview. Only while the game is a draft, waiting for payment or scheduled.",
    cannot: ["Cannot cancel a running or finished game.", "Cannot refund: a paid game becomes credit.", "For a PAID game only a person can approve it, on a page, with their own organizer key. The AI cannot.", "The limited AI key cannot cancel a game that was never paid."],
    can: ["Cancels the game.", "Turns a payment into credit for a later game.", "Offers reopen_game or clone_game afterwards."],
  },
  list_guests: {
    why: "So the organizer can see how many guests have joined.",
    when_note: "While the game is scheduled or running.",
    cannot: ["Never shows names, numbers or e-mails.", "Cannot remove or add guests."],
    can: ["Shows how many guests joined, with ticket ids only."],
  },
  game_results: {
    why: "So the organizer can see which prizes were won and in which round.",
    when_note: "While the game runs and after it ended.",
    cannot: ["Cannot pick or change winners: the software decides them.", "Never shows winners' names or numbers."],
    can: ["Shows which prizes were won, in which round, and by how many tickets."],
  },
  list_prizes: {
    why: "So the organizer can see which prizes are won and which still have to be given.",
    when_note: "During and after the game.",
    cannot: ["Never shows winners' names or numbers: the organizer sees them in the console.", "Cannot change a prize."],
    can: ["Lists prizes won by ticket number and whether each has been given."],
  },
  mark_prize_given: {
    why: "So the organizer keeps a true record of which prizes have reached their winners.",
    when_note: "Only after a person confirms the prize was handed over.",
    cannot: ["Cannot give a prize or pay anyone.", "Cannot decide who wins."],
    can: ["Marks one prize as given, or takes the tick back."],
  },
  announce: {
    why: "So the organizer can show one short message to every guest during the event.",
    when_note: "While the game is scheduled or running, only when the organizer gives the words.",
    cannot: ["No links, no personal data, at most 160 characters.", "Cannot reply to a guest."],
    can: ["Shows one message on every phone and the big screen.", "Clears the message when you send an empty text."],
  },
  live_handover: {
    why: "So the live buttons stay in human hands: this tells you who presses what and gives the person the right page.",
    when_note: "When the game is about to start or is running and the organizer asks to start, pause, resume, stop or draw.",
    cannot: ["The AI never presses start, pause, resume, stop, next number, draw now or decides a claim.", "Changes nothing."],
    can: ["Gives the person the page where they press the button and says what to press."],
  },
  list_game_control_requests: {
    why: "So the organizer sees pause, resume or stop requests that are waiting for them.",
    when_note: "While the game is running.",
    cannot: ["Cannot approve or refuse a request: only the organizer does, in the console."],
    can: ["Lists the requests that are waiting for approval."],
  },
  game_timeline: {
    why: "So the organizer knows when the game ends, whether it started, and when guest data is erased.",
    when_note: "Any time after the game is scheduled.",
    cannot: ["Cannot change times.", "Never shows guests' data."],
    can: ["Shows the planned end, whether it started, and the erase date for guest data."],
  },
  report_link_status: {
    why: "So the organizer knows if the end-of-game report is ready and has been sent.",
    when_note: "After the game ended.",
    cannot: ["Never shows the report link: it goes only to the organizer's e-mail.", "Cannot send the report."],
    can: ["Says if the report is ready and sent."],
  },
  erase_guest_data: {
    why: "So the organizer can delete guests' personal records before the system does it by itself.",
    when_note: "Only after the game ended or was cancelled, and only when the organizer clearly asks. This cannot be undone.",
    cannot: ["Cannot erase a running game.", "Cannot bring the data back.", "Not available to the game's limited AI key."],
    can: ["Permanently deletes every guest's name, number and technical record for this game. Winner records stay."],
  },
  clone_game: {
    why: "So the organizer can run the same game again without typing everything once more.",
    when_note: "For a game that ended or was cancelled, or to copy any game into a new draft.",
    cannot: ["Never copies the payment, guests, Hosts or the date: give a new start time.", "Not available to the game's limited AI key."],
    can: ["Makes a NEW free draft with the same settings and prizes."],
  },
  retire_team_member: {
    why: "So the organizer can switch off one Host's or Co-host's key at once, for example when someone leaves.",
    when_note: "Only when the organizer clearly asks. Use the member id from team_overview.",
    cannot: ["Cannot be undone: a retired key never works again.", "Cannot add anyone.", "Not available to the game's limited AI key."],
    can: ["Retires one Host or Co-host so their key stops working at once."],
  },
  change_extra_settings: {
    why: "So the organizer can set who may join, breaks, the opening and closing moment, and the company name and colour.",
    when_note: "Before the game starts, only when the organizer asks for these extras.",
    cannot: ["No links, videos or logos.", "Cannot replace console-made breaks that carry a link or a video: refuses and says so.", "Host-calling mode needs the person's typed sentence."],
    can: ["Sets who can join, breaks, lucky draws, opening and closing moments, brand name and colour, Co-host limit.", "Each list replaces the old one."],
  },
  reopen_game: {
    why: "So the organizer can bring a cancelled, already paid game back at a new date without paying again.",
    when_note: "Only for a CANCELLED game that was paid, within 365 days of the payment, and only when the organizer asks.",
    cannot: ["Cannot pay or charge anything.", "Cannot reopen a game that was never paid: use clone_game.", "Only a person can approve it, on a page, with their own organizer key. The AI cannot."],
    can: ["Moves the paid game to a new start time.", "Keeps the payment with the game: nothing more is due."],
  },
  list_activity: {
    why: "So the organizer can see what the AI did through this gateway.",
    when_note: "When the organizer asks what was done, or after a problem.",
    cannot: ["Never shows keys or what was sent.", "The list is lost when the gateway restarts."],
    can: ["Lists the latest calls: time, step, game id, kind of key and result."],
  },
  list_signin_keys: {
    why: "So the organizer can see which sign-in keys exist and which one is in use.",
    when_note: "Only when the organizer asks about keys.",
    cannot: ["Never shows a key itself.", "Cannot retire, replace or create keys.", "Not available to the game's limited AI key."],
    can: ["Lists each key's id, kind, whether it is retired and when it was made."],
  },
  request_fresh_ai_key: {
    why: "So the organizer can get a safer 24-hour AI key by e-mail instead of giving the AI their organizer key.",
    when_note: "When the organizer wants to work with an AI and has no limited AI key.",
    cannot: ["The new key is e-mailed to the organizer and never shown to the AI.", "Few fresh keys can be open at once.", "Not available to the game's limited AI key."],
    can: ["Asks the game to e-mail a new AI key that works for 24 hours."],
  },
};

// The order in which next steps are numbered on the chat screen (at most 6 are shown, the rest stay available by name). First = most useful first.
export const screenOrder = ["create_game", "change_settings", "create_payment_link", "share_payment_link", "game_status", "plan_start_time", "set_guest_invites", "change_extra_settings", "payment_status", "list_games", "live_handover", "announce", "game_results", "list_prizes", "mark_prize_given", "list_guests", "game_timeline", "cancel_game_preview", "cancel_game", "reopen_game", "clone_game", "report_link_status", "erase_guest_data", "list_game_control_requests", "team_overview", "list_activity", "list_signin_keys", "request_fresh_ai_key", "retire_team_member", "check_key"];
