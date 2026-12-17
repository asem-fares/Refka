// Strings (English + Egyptian Arabic), error text and small formatters. No DOM here.
import { money as fmtMoney } from '../lib/region.js';
export const T = {
  en: {
    hoursH: 'Opening hours', womenH: 'Women-only hours', allWomen: 'This gym is for women only.', allMen: 'This gym is for men only.',
    hEvery: 'Every day', h24: 'Open 24 hours', hAm: 'AM', hPm: 'PM', hMid: 'Midnight', hNoon: 'Noon', hLine: '{d}: {a} to {b}', hSep: ', ',
    wd0: 'Sun', wd1: 'Mon', wd2: 'Tue', wd3: 'Wed', wd4: 'Thu', wd5: 'Fri', wd6: 'Sat', hOpenNow: 'Open now', hClosedNow: 'Closed now', hWomenNow: 'Women-only hours now',
    payBank: 'Bank transfer', payBankL: 'Transfer details', bankTo: 'Send {a} by bank transfer to', refHB: 'From the transfer or wallet receipt, so the desk can match it.',
    back: 'Back', retry: 'Try again', loading: 'Loading…', cancel: 'Cancel', save: 'Save', close: 'Close', copy: 'Copy', copied: 'Copied', copyFail: 'Could not copy. Press and hold the text to copy it.',
    next: 'Next', you: 'You', langName: 'English', otherLang: 'العربية', powered: 'Powered by Refka',
    tabHome: 'Home', tabRefka: 'Refka', tabMe: 'Me', refka: 'Refka', bTT: 'Train together?',
    g_muscle: 'Build muscle', g_fat: 'Lose fat', g_fit: 'Get fit', g_strength: 'Strength', g_crossfit: 'CrossFit', g_fight: 'Fighting sports',
    s_morning: 'Morning', s_afternoon: 'Afternoon', s_evening: 'Evening', s_late: 'Late night',
    x_new: 'Under 6 months', x_mid: '6 to 24 months', x_adv: '2 to 5 years', x_pro: '5+ years',
    d0: 'Sun', d1: 'Mon', d2: 'Tue', d3: 'Wed', d4: 'Thu', d5: 'Fri', d6: 'Sat', today: 'Today', tomorrow: 'Tomorrow',
    rt_train: 'Train together', rt_spot: 'Spot me',
    // entry
    loadFailH: 'Could not connect', loadFailP: 'Check your internet and try again.',
    noGymH: 'Ask your gym for its link', noGymP: 'This app opens from your gym\'s own link or QR code. Ask the front desk to send it to you, then open it on this phone.',
    badGymH: 'We could not find this gym', badGymP: 'The link may be mistyped, or the gym is not live yet. Ask your gym for its link.',
    joinH: 'Join {g} on your phone', joinP: 'Your membership, your check-in QR and the people you train with, in the gym\'s own app.',
    joinSafe: 'Your number is never shown to other members.',
    phoneL: 'Mobile number', pinL: 'PIN (6 digits)', pinHint: 'First time here? Choose 6 digits you will remember.', pin2L: 'Type the PIN again',
    forgotPin: 'Forgot your PIN?', forgotPinP: 'Ask the front desk at {g} for a new PIN. They give it to you in a few seconds, and your membership and workouts stay as they are.', forgotPinNoAcc: 'Forgot it? The front desk can give you a new PIN.',
    go: 'Continue', e_phone: 'Enter your mobile number, for example {ex}.', e_pin: 'The PIN is 6 digits.', e_pin2: 'The two PINs are not the same.',
    noAccH: 'No account with this number and PIN', noAccP: 'If you already have an account, check the PIN and try again. First time here? Create your account with this number.',
    createAcc: 'Create my account', newAccH: 'Create your account', newAccP: 'Type your PIN once more so we know it is right.', changeNum: 'Use another number',
    aboutH: 'About you', aboutP: 'So {g} knows who you are. Other members see your name, never your number.',
    nameL: 'Your name', sex: 'You are', man: 'A man', woman: 'A woman', by: 'Birth year',
    e_about: 'Add your name, choose a man or a woman, and add your birth year.', e_year: 'Enter a birth year like 1998.',
    joinGo: 'Join {g}', notYou: 'Not your number? Sign out',
    matchedH: 'Welcome, {n}', matchedTag: 'On the gym\'s list', matchedP: '{g} already has your number on its members list, so your membership is ready.',
    guestH: 'One step left, {n}', guestTag: 'Waiting for the gym', guestP: 'Your number is not on {g}\'s list yet, so the gym has to approve you first. Tell the front desk you joined. Until then the check-in QR and the community stay closed.',
    openApp: 'Open my app',
    // home
    hi: 'Hi {n}', st_active: 'Active', st_soon: 'Ends soon', st_ended: 'Ended', st_guest: 'Waiting for the gym', st_none: 'No package yet',
    memH: 'Membership', endsOn: 'Ends {d}', endedOn: 'Ended {d}', noEnd: 'No end date', daysLeft: 'days left', daysLeftFew: 'days left', visitsLeft: 'Visits left: {n}', frozenTill: 'Frozen until {d}. Your days are paused.', balanceDue: '{a} still to pay. You can pay it at the front desk.', lastDay: 'Last day is today',
    guestCard: '{g} has not approved you yet. Tell the front desk you joined.',
    qrH: 'Your check-in QR', qrP: 'Show it at the desk. It changes every minute, so a screenshot will not work.',
    qrGuest: 'Your QR opens once {g} approves you.', qrExpired: 'Your membership has ended, so the QR is off. Renew to get it back.',
    qrNone: 'The QR is not available right now.', qrFail: 'Could not refresh the QR. Check your internet.', qrNew: 'Get a new code',
    hereNow: 'At the gym now', weekIns: 'Your check-ins this week',
    renew: 'Renew', payFirst: 'Pay for a package', rnWait: 'Waiting for {g} to confirm', rnWaitP: 'The desk checks your payment and confirms. Your new end date shows here after that.',
    aboutGym: 'About {g}',
    // renew
    rnH: 'Pay {g}', rn1: 'Pick a package', rn2: 'How do you want to pay?', rn3: 'Send the proof',
    month1: '1 month', monthN: '{n} months', offerUntil: 'Offer until {d}', daysN: '{n} days', visitsN: '{n} visits', qrStale: 'This code is out of date. Connect to the internet to get a new one, or give the desk your member number.', homeCached: 'Could not refresh. This is what we saw last time.',
    payInsta: 'InstaPay', payWallet: 'Wallet', payDesk: 'Cash at the desk',
    instaTo: 'Send {a} by InstaPay to', walletTo: 'Send {a} to this wallet number', cashP: 'Pay {a} at the front desk. They confirm it and your membership updates here.',
    ref: 'Transaction reference', refH: 'From the InstaPay or wallet receipt, so the desk can match it.', e_ref: 'Add the reference number from the receipt, at least 4 characters.',
    e_pick: 'Pick a package and how you will pay.', sendProof: 'Send to {g}', cashGo: 'I will pay at the desk',
    noPkgs: '{g} has not added packages to the app yet. Ask the front desk.', noPay: '{g} has not set up payment in the app yet. Pay at the front desk.',
    rnSent: 'Sent. {g} will confirm it.', rnGuest: 'You can pay now. The desk approves you and confirms the payment together.',
    // gym page
    pkgs: 'Packages', howPay: 'How to pay', payInstaL: 'InstaPay address', payWalletL: 'Wallet number', payCashL: 'Cash is accepted at the front desk.',
    // refka tab
    rkFor: 'For you', rkFeed: 'Feed', rkReq: 'Requests', rkMine: 'My Refkas',
    search: 'Search by name', sugP: 'People who come when you do are first. Nobody can message you before you say yes.',
    noSug: 'Nobody to suggest right now. Add your training times in Me so we can find people who come when you do.', noFound: 'No one by that name.',
    ovl: 'You both come: {d}', sentAlready: 'Request sent', answer: 'Answer the request', chat: 'Chat',
    gateGuest: 'This opens once {g} approves you. Tell the front desk you joined.', gateExpired: 'Your membership has ended. Renew to see people and to be seen.',
    reqH: 'Train together with {n}?', type: 'Type', whenDay: 'Which day', whenR: 'What time', noFree: 'No free text before a yes, so a request can never carry a phone number or a bad word.',
    sendR: 'Send request', reqSent: 'Sent. {n} sees it now.', e_slot: 'Choose a day and a time.',
    inH2: 'Waiting for you', outH: 'You sent', accept: 'Accept', notNowR: 'Not now', waiting: 'Waiting for {n}', accepted: '{n} said yes', declinedOut: 'Not this time', cancelledOut: 'Cancelled',
    cancelReq: 'Cancel request', noReq: 'No requests waiting. Send one from For you.', noOut: 'You have not sent any requests yet.',
    acceptedT: 'You and {n} are a Refka now.', declinedT: 'Request declined.', cancelledT: 'Request cancelled.',
    mineEmpty: 'No Refka yet. Send "Train together?" to someone who comes when you do.', noMsgs: 'No messages yet. Say hi.', youPfx: 'You: ', since: 'Since {d}',
    // person
    goal: 'Goal', level: 'Level', when: 'Comes', block: 'Block', report: 'Report',
    blockH: 'Block {n}?', blockP: 'You will not see each other anywhere in the app. Any Refka or request between you ends. They are not told.', blocked: 'Blocked. You will not see each other anywhere.',
    reportH: 'Report {n}', reportPostH: 'Report this post', reportP: 'It goes to {g} only. The person is not told.', reportDo: 'Send report', reported: 'Report sent to {g}. They are not told.',
    rs_harassment: 'Harassment', rs_offensive: 'Rude or offensive', rs_spam: 'Fake or spam', rs_other: 'Something else', e_reason: 'Choose a reason.',
    // feed
    feedP: 'The whole gym, one family. Everyone who can see your profile sees your posts. Chats stay private.',
    postPh: 'Share something with the gym', addPhoto: 'Add a photo', chPhoto: 'Change photo', rmPhoto: 'Remove photo', postBtn: 'Post', posted: 'Posted to the feed.', postSent: 'Sent. It shows once {g} approves it.',
    feedEmpty: 'No posts yet. Be the first.', respect: 'Respect', respected: 'Respect sent', respectN: '{n} Respect, only you see this', pendingP: 'Waiting for {g} to approve',
    delPost: 'Delete', delPostH: 'Delete this post?', delPostP: 'It disappears from the feed for everyone.', deleted: 'Post deleted.', more: 'Show more', postOpts: 'Post options',
    e_post: 'Write something or add a photo.', e_img: 'Could not read this photo. Try another one.', photoAlt: 'Photo posted by {n}',
    // chat
    typeMsg: 'Message', send: 'Send', chatEmpty: 'You are a Refka now. Say hi and agree on a time.', chatOpts: 'Chat options',
    endRefka: 'End this Refka', endH: 'End your Refka with {n}?', endP: 'The chat closes for both of you. You can send a new request later.', endDo: 'End Refka', ended: 'Refka ended.',
    chatEnded: 'This Refka has ended, so the chat is closed.', sendFail: 'Not sent', resend: 'Send again',
    // me
    editProfile: 'Edit profile', privacy: 'Privacy', lang: 'Language', signOut: 'Sign out', signOutH: 'Sign out of this phone?', signOutP: 'You will need your number and PIN to come back.',
    bioL: 'A line about you (optional)', bioPh: 'For example: evenings, working on my squat', goalL: 'Your goal', levelL: 'How long you have trained', timesL: 'When you come',
    timesH: 'Pick every time that fits. We use it to suggest people.', savedT: 'Saved.', e_name: 'Add your name.',
    pvSee: 'Who sees my profile and posts',
    pvAll: 'Everyone at {g}', pvAllP: 'Members of {g} can see your profile and posts and send you "Train together?". A man and a woman see each other only when both chose this option.',
    pvAllPNoCross: 'At {g} men and women do not see each other in the app, so only your own gender sees you.',
    pvGender_m: 'Men only', pvGender_f: 'Women only',
    pvGenderP_m: 'Only men at {g} see your profile and posts or send you requests. Women do not see you.', pvGenderP_f: 'Only women at {g} see your profile and posts or send you requests. Men do not see you.',
    pvNone: 'Nobody', pvNoneP: 'You do not show up in For you or in the feed, and nobody can send you a request. Refkas you already have can still chat with you.',
    pvReq: 'Whatever you choose, nobody can message you before you accept their request.', pvMinor: 'Because you are under 18, only members under 18 see you, and you only see them.',
    e_joinDup: 'This number is already linked to another account at this gym. Ask the front desk.', e_joinFull: 'The gym cannot take new sign-ups from the app right now. Ask the front desk.',
    limitPost: 'You reached today\'s limit of posts. Try again tomorrow.', limitChat: 'You are sending too fast. Wait a moment.', limitReport: 'You sent many reports today. If it is urgent, talk to the front desk.',
    st_hidden: 'Hidden by the gym', joinAgainP: 'You already have a Refka account as {n}. Join {g} with the same profile.', viewProfile: 'View profile',
    avatarL: 'Profile photo', yourNumber: 'Your number', hiddenChat: 'You two can no longer see each other, so the chat is closed.', memEnded: 'Your membership has ended.',
    signedOutT: 'Your session ended. Sign in again.', unread: 'new', e_nameShort: 'Your name needs at least 2 letters.', codeIn: 'New code in {s}s',
    // time
    justNow: 'Just now', agoM: '{n} min ago', agoH: '{n}h ago', agoD: '{n}d ago',
    // v1.1
    tabTrain: 'Train', tabGym: 'Gym', tabStaff: 'Staff',
    gateSocialOff: 'Finding training partners and the feed are for members 18 and over, once the gym has your details. Your QR and workouts work as usual.',
    g_sport: 'For a sport', g_health: 'Health', lv_beginner: 'Beginner', lv_intermediate: 'Intermediate', lv_advanced: 'Advanced', s_early: 'Early morning',
    f_weights: 'Weights', f_cardio: 'Cardio', f_functional: 'CrossFit or functional', f_classes: 'Classes', f_mixed: 'A mix',
    y_0: 'Under 1 year', y_1: '1 to 3 years', y_3: '3+ years', pt_yes: 'Yes', pt_maybe: 'Maybe', pt_no: 'No', pp_same: 'Same gender', pp_any: 'Anyone',
    delDoneH: 'Your account is deleted', delDoneP: 'Your profile, posts, messages and workouts are gone. Your membership stays with the gym as before you joined the app.', delDoneGo: 'Done',
    pendH: 'Waiting for the gym to confirm it\'s you', pendP: 'Show this screen at the desk. They check your name and number, then your QR and everything else open.',
    pendShort: 'Show your screen at the desk so {g} can confirm it\'s you.', st_pending: 'Waiting for the desk', memNo: 'Member number', qrCodeL: 'Or tell the desk this code',
    qrPending: 'Your QR opens once the desk at {g} confirms it\'s you.',
    offline: 'You are offline. Your data shows again when the internet is back.',
    instH: 'Put {g} on your home screen', instP: 'Opens in one tap, like any app.', instGo: 'Install the app', instDone: 'Installed. Find it on your home screen.',
    instIosP: 'Opens in one tap, like any app. Three steps in Safari:', instIos1: 'Tap the Share button at the bottom', instIos2: 'Choose "Add to Home Screen"', instIos3: 'Tap Add',
    teamH: 'The team', teamEmpty: 'The gym has not added its team to the app yet.',
    qGoal: 'What is your goal?', qLevel: 'Your level', qDays: 'Days a week you train', qDaysH: 'A rough number is fine.', qTimes: 'When do you usually come?', qFocus: 'What do you train most?',
    qYears: 'How long have you trained?', qPartner: 'Looking for a training partner?', qPref: 'Train with',
    privOnly: 'Only you see this. Your gym does not.', heightL: 'Height (cm)', weightL: 'Weight (kg)', injL: 'Injuries or pain to work around (optional)', injH: 'For example: lower back, left knee.', injPh: 'Nothing',
    e_height: 'Height should be in cm, between 100 and 230.', e_weight: 'Weight should be in kg, between 30 and 300.',
    ob1H: 'Your goal', ob1P: 'Three quick screens so the app fits you. Skip any time.', ob2H: 'How you train', ob2P: 'We use this to suggest people who come when you do.',
    ob3H: 'Partner and body', ob3P: 'The last one. Your body data stays private.', obDone: 'Done', obSkip: 'Skip', obStep: 'Step {n} of {m}',
    answersH: 'My training', answersSub: 'Goal, level, times, private body data', partnerH: 'Training partner', privH: 'Private',
    delAcc: 'Delete my account', delH: 'Delete your Refka account?', delP: 'This removes you from the app at {g} and anywhere else you joined:',
    delW1: 'Your profile and photo', delW2: 'Your posts, messages and requests', delW3: 'Your workouts and private body data', delW4: 'Your link to your membership at {g}',
    delKeep: 'Your membership and payments stay with {g}. You can join the app again later with your number.', delNext: 'Continue', delGo: 'Yes, delete everything',
    delSure: 'This cannot be undone', delSureP: 'Everything listed is deleted now and cannot come back.', delKeepBtn: 'Keep my account',
    minN: '{n} min', repsN: '{n} reps', kgReps: '{kg} kg × {r}', plusN: '+{n}', exN: '{n} exercises', setsN: '{n} sets', byCoach: 'By {n}', coach: 'your trainer',
    histEmpty: 'No workouts yet. Log your first one above.', bestsEmpty: 'Your best lifts show here after your first workout.', copyToday: 'Do it again today',
    logNew: 'Log today\'s workout', copyLast: 'Copy last session', trainH: 'Today at the gym', trainP: 'Log sets as you go. Big buttons, works with sweaty hands.', bestsH: 'Best lifts', histH: 'History',
    decline: 'Decline', linkOnT: '{n} can log your workouts now.', invH: '{n} wants to log your workouts', invP: 'Your trainer records your sessions here. You see everything and can end it any time.',
    linkEnd: 'End', linkEndH: 'Stop {n} logging your workouts?', linkEndP: '{n} will not see your workouts any more. What was logged stays in your history.', linkEndDo: 'End the link', linkEndedT: 'Your trainer no longer sees your workouts.',
    linkOnP: '{n} can log your workouts and see your history.', waitingTag: 'Waiting', linkWaitP: 'Waiting for {n} to accept.',
    linkAsk: 'Let my trainer log my workouts', linkAskP: 'Pick your trainer. Nothing is shared until they accept.', pickTrainer: 'Pick your trainer', pickTrainerP: 'Your trainer can then log your sessions and see your history. You can end it any time.',
    noTrainers: '{g} has not added trainers to the app yet.', linkAskBtn: 'Ask', linkSentT: 'Sent to {n}.',
    less: 'down', more2: 'up', logFor: 'Workout for {n}', logH: 'Today\'s workout', logEmpty: 'Add your first exercise.',
    setL: 'Set', kgL: 'kg', minL: 'min', repsL: 'reps', setDone: 'Set {n} done', addSet: 'Set', rmSet: 'Set', rmEx: 'Remove {n}', addEx: 'Add exercise',
    saveW: 'Save workout', e_log: 'Add at least one exercise with a set.', savedFor: 'Saved to {n}\'s log.', savedW: 'Workout saved.',
    e_consent: 'This member has not allowed you to log their workouts.', clearLog: 'Start over', wTitle: 'Name (optional)', wTitlePh: 'For example: Push day', wNote: 'Note (optional)', wNotePh: 'How did it feel?',
    exSearch: 'Search exercises', allParts: 'All', addOwn: 'Add "{n}"', exNone: 'No exercise with that name.',
    to: 'to', notStaff: 'You are not on the team list of {g}.', staffRole: 'Team', myRole: 'My role', myShift: 'My shift', noShift: 'No shift set yet. Ask the manager.',
    clockH: 'Clock in or out', clockedInTag: 'Clocked in', clockedOutTag: 'Clocked out', clockedInAt: 'Clocked in at', clockedOutAt: 'Clocked out at',
    clk1: 'Open your phone camera', clk2: 'Scan the code on the reception screen', clk3: 'Allow location when asked', clkNote: 'Location is checked only at the moment you clock in or out.',
    clientsH: 'My clients', invite: 'Invite', clientsEmpty: 'No clients yet. Invite a member, or ask them to pick you in their Train tab.',
    lastW: 'Last workout {d}', noWYet: 'No workouts yet', clientOnT: 'You can log {n}\'s workouts now.', clientAsks: 'Wants you to log their workouts',
    inviteH: 'Invite a member', inviteP: 'They get a request in their app. Nothing is shared until they accept.', inviteHint: 'The member finds it on the Home screen of the app, on the membership card.',
    e_memno: 'Type the member number.', e_memnoNone: 'No active member with this number. Check it with the member.',
    teamLater: 'The team shows once {g} confirms your membership.', trainLater: 'Your workout log opens once {g} confirms your membership.', trainsTag: 'Trains members',
    inviteBtn: 'Invite', inviteSentT: 'Invite sent to {n}.', e_inviteDup: 'You already have a link or an invite with this member.',
    logClient: 'Log {n}\'s session', clientHistEmpty: 'No workouts yet. Log the first session.',
    // staff clock page
    ckTitle: 'Staff clock', ckWorking: 'Checking the code and your location…', ckNoTokH: 'Scan the code at the desk', ckNoTokP: 'This page opens when you scan the staff code on the reception screen with your phone camera.',
    ckSignIn: 'Sign in', ckNoAccP: 'Check the PIN. First time on this phone with this number? Create your account; the gym links it to your name on the team list.',
    ckAuthH: 'Sign in once', ckAuthP: 'Your number and PIN, the same as in the {g} app. This phone remembers you after that.', ckRemember: 'Only you can clock with your account. Do not share your PIN.', ckForgotP: 'Ask your manager or the front desk for a new PIN. They can set one in a few seconds.',
    ckLocGo: 'Share location and clock', ckLocH: 'Your location, just now', ckLocP: '{g} checks that you are inside the gym when you clock in or out.',
    ckLoc1: 'Only this moment is checked. You are not tracked.', ckLoc2: 'When your phone asks, tap Allow.',
    ckIn: 'Clocked in', ckOut: 'Clocked out', ckLate: '{n} min late', ckNewDevice: 'New phone for your account. The manager will confirm it is yours.',
    ckInNext: 'Scan the code again when you leave.', ckOutNext: 'Have a good rest. See you on your next shift.', ckScanAgain: 'Scan the code on the reception screen again.',
    ckExpH: 'This code expired', ckExpP: 'The code on the screen changes every 30 seconds. Scan it again.',
    ckFarH: 'You are not at the gym', ckFarP: 'Clock in from inside {g}. If you are inside, turn on precise location and try again.',
    ckLocOffH: 'Location is off', ckLocOffP: 'Allow location for this page in your browser settings, then try again. We only check it at this moment.',
    ckLocFailH: 'Could not find your location', ckLocFailP: 'Step closer to a window or turn on precise location, then try again.',
    ckNotStaffH: 'Not on the team list', ckNotStaffP: 'This number is not on the team list of {g}. Ask the manager to add it, or sign in with another number.',
    ckSoonH: 'You just clocked', ckSoonP: 'Wait 2 minutes before clocking again.', ckOtherNum: 'Use another number', ckFailH: 'Could not clock',
    // v1.3 member notices: inbox, consent, notifications
    nInbox: 'Messages', nInboxN: 'Messages, {n} new', nInboxH: 'Messages from {g}', nEmptyH: 'Nothing here yet', nEmptyP: 'Reminders about your membership from {g} will show here.',
    nOlder: 'Show older', nNew: 'New', nFrom: 'From {g}',
    cH: 'Stay in the loop', cP: '{g} can send you a few useful messages in this app. You choose which ones, and you can change it any time in Me.',
    cRem: 'Reminders about my membership and payments', cRemH: 'Before it ends and when a payment is due. Never more than a few a week.',
    cOff: 'Offers and news from {g}', cOffH: 'Only when {g} has something worth sharing.',
    pH: 'Get them as notifications', pP: 'They show on this phone even when the app is closed. Only what you chose above.',
    pOn: 'Turn on', pIsOn: 'Notifications are on for this phone.', pOffBtn: 'Turn off on this phone', pDone: 'Notifications are on.', pOffDone: 'Notifications are off on this phone.',
    pDenied: 'Notifications are blocked for this app in your phone settings. Your messages still wait for you in the bell at the top.',
    pNone: 'This browser cannot show notifications. Your messages wait for you in the bell at the top.',
    pFail: 'Notifications could not be turned on. Try again later.',
    pIosH: 'On iPhone, add the app to your Home Screen first', pIos3: 'Open {g} from your Home Screen and turn notifications on',
    pIosP: 'Until then, your messages wait for you in the bell at the top.', pAndH: 'Install the app for the best notifications',
    meNotif: 'Notifications', meNotifSub: 'Reminders, offers and this phone', nfWhat: 'What {g} may send you', nfPhone: 'This phone',
    nfRenewedNote: 'A receipt when you renew always comes, so you know it went through.',
  },
  ar: {
    hoursH: 'مواعيد الجيم', womenH: 'مواعيد الستات بس', allWomen: 'الجيم ده للستات بس.', allMen: 'الجيم ده للرجالة بس.',
    hEvery: 'كل يوم', h24: 'مفتوح 24 ساعة', hAm: 'ص', hPm: 'م', hMid: '12 بالليل', hNoon: '12 الضهر', hLine: '{d}: من {a} لـ {b}', hSep: '، ',
    wd0: 'الحد', wd1: 'الاتنين', wd2: 'التلات', wd3: 'الأربع', wd4: 'الخميس', wd5: 'الجمعة', wd6: 'السبت', hOpenNow: 'فاتح دلوقتي', hClosedNow: 'مقفول دلوقتي', hWomenNow: 'دلوقتي مواعيد الستات',
    payBank: 'تحويل بنكي', payBankL: 'بيانات التحويل', bankTo: 'حوّل {a} تحويل بنكي على', refHB: 'من إيصال التحويل أو المحفظة، عشان الديسك يطابقه.',
    back: 'رجوع', retry: 'جرّب تاني', loading: 'بنحمّل…', cancel: 'إلغاء', save: 'احفظ', close: 'اقفل', copy: 'انسخ', copied: 'اتنسخ', copyFail: 'معرفناش ننسخ. دوس على الكلام كتير عشان تنسخه.',
    next: 'التالي', you: 'إنت', langName: 'العربية', otherLang: 'English', powered: 'بيشتغل بـ Refka',
    tabHome: 'الرئيسية', tabRefka: 'رفقة', tabMe: 'أنا', refka: 'رفقة', bTT: 'نتمرن سوا؟',
    g_muscle: 'تضخيم عضل', g_fat: 'تخسيس', g_fit: 'لياقة', g_strength: 'قوة', g_crossfit: 'كروس فت', g_fight: 'رياضات قتالية',
    s_morning: 'الصبح', s_afternoon: 'الضهر', s_evening: 'بالليل', s_late: 'آخر الليل',
    x_new: 'أقل من 6 شهور', x_mid: 'من 6 شهور لسنتين', x_adv: 'من سنتين لـ 5', x_pro: 'أكتر من 5 سنين',
    d0: 'الحد', d1: 'الاتنين', d2: 'التلات', d3: 'الأربع', d4: 'الخميس', d5: 'الجمعة', d6: 'السبت', today: 'النهارده', tomorrow: 'بكرة',
    rt_train: 'نتمرن سوا', rt_spot: 'تسندني',
    loadFailH: 'مش عارفين نوصل', loadFailP: 'راجع النت وجرّب تاني.',
    noGymH: 'اطلب اللينك من الجيم بتاعك', noGymP: 'التطبيق ده بيفتح من لينك أو كود QR خاص بالجيم بتاعك. اطلبه من الديسك وافتحه على الموبايل ده.',
    badGymH: 'مش لاقيين الجيم ده', badGymP: 'ممكن اللينك مكتوب غلط، أو الجيم لسه ما اشتغلش. اطلب اللينك من الجيم بتاعك.',
    joinH: 'ادخل {g} من موبايلك', joinP: 'اشتراكك، وكود الدخول، والناس اللي بتتمرن معاهم، في تطبيق الجيم نفسه.',
    joinSafe: 'رقمك عمره ما بيظهر لأعضاء تانيين.',
    phoneL: 'رقم الموبايل', pinL: 'الرقم السري (6 أرقام)', pinHint: 'أول مرة؟ اختار 6 أرقام تفتكرهم.', pin2L: 'اكتب الرقم السري تاني',
    forgotPin: 'نسيت الرقم السري؟', forgotPinP: 'اطلب رقم سري جديد من الديسك في {g}. بيدوهولك في ثواني، واشتراكك وتمارينك زي ما هم.', forgotPinNoAcc: 'نسيته؟ الديسك يقدر يديك رقم سري جديد.',
    go: 'كمّل', e_phone: 'اكتب رقم موبايلك، مثلًا {ex}.', e_pin: 'الرقم السري 6 أرقام.', e_pin2: 'الرقمين السريين مش زي بعض.',
    noAccH: 'مفيش حساب بالرقم ده والرقم السري ده', noAccP: 'لو عندك حساب، راجع الرقم السري وجرّب تاني. أول مرة؟ اعمل حسابك بالرقم ده.',
    createAcc: 'اعمل حسابي', newAccH: 'اعمل حسابك', newAccP: 'اكتب الرقم السري مرة كمان عشان نتأكد إنه صح.', changeNum: 'استخدم رقم تاني',
    aboutH: 'عنك', aboutP: 'عشان {g} تعرفك. الأعضاء بيشوفوا اسمك بس، ورقمك لأ.',
    nameL: 'اسمك', sex: 'إنت', man: 'راجل', woman: 'ست', by: 'سنة الميلاد',
    e_about: 'اكتب اسمك، واختار راجل ولا ست، واكتب سنة ميلادك.', e_year: 'اكتب سنة الميلاد زي 1998.',
    joinGo: 'ادخل {g}', notYou: 'مش رقمك؟ اخرج',
    matchedH: 'أهلًا يا {n}', matchedTag: 'في قايمة الجيم', matchedP: '{g} عندها رقمك في قايمة الأعضاء، واشتراكك جاهز.',
    guestH: 'فاضل خطوة يا {n}', guestTag: 'مستني موافقة الجيم', guestP: 'رقمك لسه مش في قايمة {g}، فالجيم لازم يوافق عليك الأول. قول للديسك إنك سجّلت. لحد ما يوافقوا، كود الدخول والمجتمع مقفولين.',
    openApp: 'افتح تطبيقي',
    hi: 'أهلًا يا {n}', st_active: 'شغّال', st_soon: 'قرّب يخلص', st_ended: 'خلص', st_guest: 'مستني موافقة الجيم', st_none: 'لسه مفيش باقة',
    memH: 'الاشتراك', endsOn: 'بيخلص {d}', endedOn: 'خلص {d}', noEnd: 'من غير تاريخ انتهاء', daysLeft: 'يوم فاضل', daysLeftFew: 'أيام فاضلة', visitsLeft: 'فاضل لك {n}', frozenTill: 'متجمّد لحد {d}. أيامك واقفة لحد ما يخلص.', balanceDue: 'باقي {a} من تمن الباقة. تقدر تدفعه في الديسك.', lastDay: 'آخر يوم النهارده',
    guestCard: '{g} لسه ما وافقتش عليك. قول للديسك إنك سجّلت.',
    qrH: 'كود الدخول بتاعك', qrP: 'ورّيه للديسك. بيتغير كل دقيقة، فالسكرين شوت مش هتنفع.',
    qrGuest: 'كود الدخول هيفتح لما {g} توافق عليك.', qrExpired: 'اشتراكك خلص، فكود الدخول مقفول. جدّد عشان يرجع.',
    qrNone: 'كود الدخول مش متاح دلوقتي.', qrFail: 'معرفناش نجدد الكود. راجع النت.', qrNew: 'هات كود جديد',
    hereNow: 'في الجيم دلوقتي', weekIns: 'دخلت كام مرة الأسبوع ده',
    renew: 'جدّد', payFirst: 'ادفع باقة', rnWait: 'مستنيين {g} تأكد', rnWaitP: 'الديسك بيراجع الدفع ويأكد. تاريخ الانتهاء الجديد هيظهر هنا بعدها.',
    aboutGym: 'عن {g}',
    rnH: 'ادفع لـ {g}', rn1: 'اختار باقة', rn2: 'هتدفع إزاي؟', rn3: 'ابعت الإثبات',
    month1: 'شهر', monthN: '{n} شهور', offerUntil: 'العرض لحد {d}', daysN: '{n} يوم', visitsN: '{n} زيارة', qrStale: 'الكود ده قديم. اتصل بالنت عشان يجيلك كود جديد، أو قول للديسك رقم عضويتك.', homeCached: 'معرفناش نحدّث البيانات. ده آخر اللي شفناه.',
    payInsta: 'إنستاباي', payWallet: 'محفظة', payDesk: 'كاش في الديسك',
    instaTo: 'حوّل {a} بإنستاباي على', walletTo: 'حوّل {a} على رقم المحفظة ده', cashP: 'ادفع {a} في الديسك. هم يأكدوا واشتراكك يتحدّث هنا.',
    ref: 'رقم العملية', refH: 'من إيصال إنستاباي أو المحفظة، عشان الديسك يطابقه.', e_ref: 'اكتب رقم العملية من الإيصال، 4 حروف أو أرقام على الأقل.',
    e_pick: 'اختار باقة وطريقة الدفع.', sendProof: 'ابعت لـ {g}', cashGo: 'هدفع في الديسك',
    noPkgs: '{g} لسه ما ضافتش باقات في التطبيق. اسأل الديسك.', noPay: '{g} لسه ما ظبطتش الدفع في التطبيق. ادفع في الديسك.',
    rnSent: 'اتبعت. {g} هتأكد.', rnGuest: 'تقدر تدفع دلوقتي. الديسك يوافق عليك ويأكد الدفع مع بعض.',
    pkgs: 'الباقات', howPay: 'طرق الدفع', payInstaL: 'عنوان إنستاباي', payWalletL: 'رقم المحفظة', payCashL: 'الكاش مقبول في الديسك.',
    rkFor: 'ليك', rkFeed: 'الفيد', rkReq: 'الطلبات', rkMine: 'رفقاتي',
    search: 'دوّر بالاسم', sugP: 'اللي بييجوا نفس وقتك الأول. محدش يقدر يكلمك قبل ما توافق.',
    noSug: 'مفيش اقتراحات دلوقتي. ضيف مواعيد تمرينك من "أنا" عشان نلاقي ناس بتيجي نفس وقتك.', noFound: 'مفيش حد بالاسم ده.',
    ovl: 'إنتوا الاتنين بتيجوا: {d}', sentAlready: 'الطلب اتبعت', answer: 'رد على الطلب', chat: 'شات',
    gateGuest: 'ده هيفتح لما {g} توافق عليك. قول للديسك إنك سجّلت.', gateExpired: 'اشتراكك خلص. جدّد عشان تشوف الناس ويشوفوك.',
    reqH: 'تتمرن مع {n}؟', type: 'النوع', whenDay: 'يوم إيه', whenR: 'إمتى', noFree: 'مفيش كلام حر قبل الموافقة، فالطلب عمره ما يشيل رقم تليفون ولا كلمة وحشة.',
    sendR: 'ابعت الطلب', reqSent: 'اتبعت. {n} شايفه دلوقتي.', e_slot: 'اختار اليوم والوقت.',
    inH2: 'مستنيينك', outH: 'إنت بعتّ', accept: 'موافق', notNowR: 'مش دلوقتي', waiting: 'مستني {n}', accepted: '{n} وافق', declinedOut: 'مش المرة دي', cancelledOut: 'اتلغى',
    cancelReq: 'الغي الطلب', noReq: 'مفيش طلبات مستنياك. ابعت واحد من "ليك".', noOut: 'لسه ما بعتّش طلبات.',
    acceptedT: 'إنت و{n} بقيتوا رفقة.', declinedT: 'الطلب اترفض.', cancelledT: 'الطلب اتلغى.',
    mineEmpty: 'لسه معندكش رفقة. ابعت "نتمرن سوا؟" لحد بييجي نفس وقتك.', noMsgs: 'لسه مفيش رسايل. سلّم.', youPfx: 'إنت: ', since: 'من {d}',
    goal: 'الهدف', level: 'المستوى', when: 'بييجي', block: 'بلوك', report: 'إبلاغ',
    blockH: 'تعمل بلوك لـ {n}؟', blockP: 'مش هتشوفوا بعض في أي مكان في التطبيق. أي رفقة أو طلب بينكم هيخلص. ومش هيعرف.', blocked: 'اتعمل بلوك. مش هتشوفوا بعض في أي مكان.',
    reportH: 'إبلاغ عن {n}', reportPostH: 'إبلاغ عن البوست ده', reportP: 'البلاغ بيروح لـ {g} بس. وصاحبه مش هيعرف.', reportDo: 'ابعت البلاغ', reported: 'البلاغ اتبعت لـ {g}. ومحدش هيعرف.',
    rs_harassment: 'مضايقة', rs_offensive: 'كلام أو تصرف مش كويس', rs_spam: 'حساب وهمي أو سبام', rs_other: 'حاجة تانية', e_reason: 'اختار السبب.',
    feedP: 'الجيم كله عيلة واحدة. أي حد يقدر يشوف بروفايلك بيشوف بوستاتك. الشات بيفضل خاص.',
    postPh: 'اكتب حاجة للجيم', addPhoto: 'ضيف صورة', chPhoto: 'غيّر الصورة', rmPhoto: 'شيل الصورة', postBtn: 'انشر', posted: 'اتنشرت في الفيد.', postSent: 'اتبعتت. هتظهر لما {g} توافق.',
    feedEmpty: 'لسه مفيش بوستات. ابدأ إنت.', respect: 'عاش!', respected: 'عاش! اتبعتت', respectN: '{n} عاش! (العدد ده بيظهر ليك إنت بس)', pendingP: 'مستني موافقة {g}',
    delPost: 'امسح', delPostH: 'تمسح البوست ده؟', delPostP: 'هيختفي من الفيد عند الكل.', deleted: 'البوست اتمسح.', more: 'ورّيني أكتر', postOpts: 'اختيارات البوست',
    e_post: 'اكتب حاجة أو ضيف صورة.', e_img: 'معرفناش نقرا الصورة دي. جرّب صورة تانية.', photoAlt: 'صورة نشرها {n}',
    typeMsg: 'رسالة', send: 'ابعت', chatEmpty: 'بقيتوا رفقة. سلّموا واتفقوا على ميعاد.', chatOpts: 'اختيارات الشات',
    endRefka: 'أنهي الرفقة دي', endH: 'تنهي رفقتك مع {n}؟', endP: 'الشات هيتقفل عندكم إنتوا الاتنين. وتقدر تبعت طلب جديد بعدين.', endDo: 'أنهي الرفقة', ended: 'الرفقة خلصت.',
    chatEnded: 'الرفقة دي خلصت، فالشات مقفول.', sendFail: 'ما اتبعتتش', resend: 'ابعتها تاني',
    editProfile: 'عدّل البروفايل', privacy: 'الخصوصية', lang: 'اللغة', signOut: 'خروج', signOutH: 'تخرج من الموبايل ده؟', signOutP: 'هتحتاج رقمك والرقم السري عشان ترجع.',
    bioL: 'جملة عنك (اختياري)', bioPh: 'مثلًا: بتمرن بالليل وشغال على السكوات', goalL: 'هدفك', levelL: 'بقالك قد إيه بتتمرن', timesL: 'بتيجي إمتى',
    timesH: 'اختار كل الأوقات اللي بتناسبك. بنستخدمها عشان نقترح عليك ناس.', savedT: 'اتحفظ.', e_name: 'اكتب اسمك.',
    pvSee: 'مين يشوف بروفايلي وبوستاتي',
    pvAll: 'كل اللي في {g}', pvAllP: 'أعضاء {g} يقدروا يشوفوا بروفايلك وبوستاتك ويبعتولك "نتمرن سوا؟". الراجل والست بيشوفوا بعض بس لو الاتنين اختاروا الاختيار ده.',
    pvAllPNoCross: 'في {g} الرجالة والستات مش بيشوفوا بعض في التطبيق، فاللي من نفس نوعك بس هم اللي بيشوفوك.',
    pvGender_m: 'الرجالة بس', pvGender_f: 'الستات بس',
    pvGenderP_m: 'الرجالة في {g} بس هم اللي يشوفوا بروفايلك وبوستاتك ويبعتولك طلبات. الستات مش هيشوفوك.', pvGenderP_f: 'الستات في {g} بس هم اللي يشوفوا بروفايلك وبوستاتك ويبعتولك طلبات. الرجالة مش هيشوفوكي.',
    pvNone: 'محدش', pvNoneP: 'مش هتظهر في "ليك" ولا في الفيد، ومحدش يقدر يبعتلك طلب. الرفقات اللي عندك يقدروا يكلموك عادي.',
    pvReq: 'أيًّا كان اختيارك، محدش يقدر يكلمك قبل ما توافق على طلبه.', pvMinor: 'عشان سنك أقل من 18، الأعضاء اللي أقل من 18 بس هم اللي بيشوفوك، وإنت بتشوفهم هم بس.',
    e_joinDup: 'الرقم ده مربوط بحساب تاني في الجيم ده. اسأل الديسك.', e_joinFull: 'الجيم مش بتقبل تسجيل جديد من التطبيق دلوقتي. اسأل الديسك.',
    limitPost: 'وصلت لحد البوستات بتاع النهارده. جرّب بكرة.', limitChat: 'بتبعت بسرعة. استنى شوية.', limitReport: 'بعتّ بلاغات كتير النهارده. لو الموضوع مستعجل كلّم الديسك.',
    st_hidden: 'الجيم خفت البوست ده', joinAgainP: 'عندك حساب على Refka باسم {n}. ادخل {g} بنفس البروفايل.', viewProfile: 'شوف البروفايل',
    avatarL: 'صورة البروفايل', yourNumber: 'رقمك', hiddenChat: 'إنتوا الاتنين مبقاش ينفع تشوفوا بعض، فالشات اتقفل.', memEnded: 'اشتراكك خلص.',
    signedOutT: 'الجلسة خلصت. ادخل تاني.', unread: 'جديد', e_nameShort: 'اسمك لازم يكون حرفين على الأقل.', codeIn: 'كود جديد بعد {s}',
    justNow: 'دلوقتي', agoM: 'من {n} دقيقة', agoH: 'من {n} ساعة', agoD: 'من {n} يوم',
    tabTrain: 'تمرين', tabGym: 'الجيم', tabStaff: 'الشغل',
    gateSocialOff: 'البحث عن شريك تمرين والفيد للأعضاء من 18 سنة وفوق، بعد ما الجيم تسجّل بياناتك. كود الدخول والتمارين شغالين عادي.',
    g_sport: 'عشان رياضة', g_health: 'صحة', lv_beginner: 'مبتدئ', lv_intermediate: 'متوسط', lv_advanced: 'متقدم', s_early: 'الفجر',
    f_weights: 'حديد', f_cardio: 'كارديو', f_functional: 'كروس فت أو فانكشنال', f_classes: 'كلاسات', f_mixed: 'شوية من كله',
    y_0: 'أقل من سنة', y_1: 'من سنة لـ 3', y_3: 'أكتر من 3 سنين', pt_yes: 'أيوه', pt_maybe: 'ممكن', pt_no: 'لأ', pp_same: 'نفس النوع', pp_any: 'أي حد',
    delDoneH: 'حسابك اتمسح', delDoneP: 'البروفايل والبوستات والرسايل والتمارين اتمسحوا. اشتراكك فاضل مع الجيم زي ما كان قبل التطبيق.', delDoneGo: 'تمام',
    pendH: 'مستنيين الجيم تأكد إنه إنت', pendP: 'ورّي الشاشة دي للديسك. هيتأكدوا من اسمك ورقمك، وبعدها كود الدخول وكل حاجة تفتح.',
    pendShort: 'ورّي شاشتك للديسك عشان {g} تأكد إنه إنت.', st_pending: 'مستني الديسك', memNo: 'رقم العضوية', qrCodeL: 'أو قول للديسك الكود ده',
    qrPending: 'كود الدخول هيفتح لما ديسك {g} يأكد إنه إنت.',
    offline: 'مفيش نت دلوقتي. بياناتك هترجع تظهر لما النت يرجع.',
    instH: 'حط {g} على الشاشة الرئيسية', instP: 'يفتح بدوسة واحدة زي أي تطبيق.', instGo: 'نزّل التطبيق', instDone: 'اتنزّل. هتلاقيه على الشاشة الرئيسية.',
    instIosP: 'يفتح بدوسة واحدة زي أي تطبيق. 3 خطوات في سفاري:', instIos1: 'دوس على زرار المشاركة تحت', instIos2: 'اختار "إضافة إلى الشاشة الرئيسية"', instIos3: 'دوس إضافة',
    teamH: 'فريق الجيم', teamEmpty: 'الجيم لسه ما ضافتش الفريق في التطبيق.',
    qGoal: 'هدفك إيه؟', qLevel: 'مستواك', qDays: 'بتتمرن كام يوم في الأسبوع؟', qDaysH: 'رقم تقريبي كفاية.', qTimes: 'بتيجي إمتى عادةً؟', qFocus: 'بتتمرن إيه أكتر؟',
    qYears: 'بقالك قد إيه بتتمرن؟', qPartner: 'بتدور على حد تتمرن معاه؟', qPref: 'تتمرن مع',
    privOnly: 'ده ليك إنت بس. الجيم مش بيشوفه.', heightL: 'الطول (سم)', weightL: 'الوزن (كجم)', injL: 'إصابات أو وجع لازم ناخد بالنا منه (اختياري)', injH: 'مثلًا: أسفل الضهر، الركبة الشمال.', injPh: 'مفيش',
    e_height: 'الطول بالسنتي، من 100 لـ 230.', e_weight: 'الوزن بالكيلو، من 30 لـ 300.',
    ob1H: 'هدفك', ob1P: '3 شاشات سريعة عشان التطبيق يناسبك. تقدر تعدّي في أي وقت.', ob2H: 'بتتمرن إزاي', ob2P: 'بنستخدم ده عشان نقترح عليك ناس بتيجي نفس وقتك.',
    ob3H: 'الشريك والجسم', ob3P: 'آخر واحدة. بيانات جسمك بتفضل سر.', obDone: 'خلصت', obSkip: 'عدّي', obStep: 'خطوة {n} من {m}',
    answersH: 'تمريني', answersSub: 'الهدف، المستوى، المواعيد، بيانات الجسم السرية', partnerH: 'شريك التمرين', privH: 'سري',
    delAcc: 'امسح حسابي', delH: 'تمسح حسابك على Refka؟', delP: 'ده هيشيلك من التطبيق في {g} وفي أي جيم تاني دخلته:',
    delW1: 'البروفايل والصورة', delW2: 'البوستات والرسايل والطلبات', delW3: 'التمارين وبيانات الجسم السرية', delW4: 'ربطك باشتراكك في {g}',
    delKeep: 'اشتراكك ومدفوعاتك فاضلين مع {g}. تقدر تدخل التطبيق تاني بعدين برقمك.', delNext: 'كمّل', delGo: 'أيوه، امسح كل حاجة',
    delSure: 'مفيش رجوع في الخطوة دي', delSureP: 'كل اللي فوق هيتمسح دلوقتي ومش هيرجع.', delKeepBtn: 'خلّي حسابي',
    minN: '{n} دقيقة', repsN: '{n} عدة', kgReps: '{kg} كجم × {r}', plusN: '+{n}', exN: '{n} تمرين', setsN: '{n} مجموعة', byCoach: 'سجّله {n}', coach: 'الكوتش',
    histEmpty: 'لسه مفيش تمارين. سجّل أول واحد من فوق.', bestsEmpty: 'أحسن أرقامك هتظهر هنا بعد أول تمرين.', copyToday: 'كرّره النهارده',
    logNew: 'سجّل تمرين النهارده', copyLast: 'انسخ آخر تمرين', trainH: 'النهارده في الجيم', trainP: 'سجّل المجموعات وإنت بتتمرن. زراير كبيرة تنفع بإيد عرقانة.', bestsH: 'أحسن أرقامك', histH: 'اللي فات',
    decline: 'لأ', linkOnT: '{n} يقدر يسجّل تمارينك دلوقتي.', invH: '{n} عايز يسجّل تمارينك', invP: 'الكوتش بيسجّل تمارينك هنا. إنت شايف كل حاجة وتقدر توقف في أي وقت.',
    linkEnd: 'وقّف', linkEndH: 'توقّف {n} عن تسجيل تمارينك؟', linkEndP: '{n} مش هيشوف تمارينك تاني. اللي اتسجّل هيفضل عندك.', linkEndDo: 'وقّف الربط', linkEndedT: 'الكوتش مبقاش بيشوف تمارينك.',
    linkOnP: '{n} يقدر يسجّل تمارينك ويشوف اللي فات.', waitingTag: 'مستني', linkWaitP: 'مستنيين {n} يوافق.',
    linkAsk: 'خلّي الكوتش يسجّل تمارينك', linkAskP: 'اختار الكوتش بتاعك. مفيش حاجة بتتشارك قبل ما يوافق.', pickTrainer: 'اختار الكوتش بتاعك', pickTrainerP: 'الكوتش هيقدر يسجّل تمارينك ويشوف اللي فات. وتقدر توقف في أي وقت.',
    noTrainers: '{g} لسه ما ضافتش كوتشات في التطبيق.', linkAskBtn: 'اطلب', linkSentT: 'اتبعت لـ {n}.',
    less: 'أقل', more2: 'أكتر', logFor: 'تمرين {n}', logH: 'تمرين النهارده', logEmpty: 'ضيف أول تمرين.',
    setL: 'مجموعة', kgL: 'كجم', minL: 'دقيقة', repsL: 'عدات', setDone: 'مجموعة {n} خلصت', addSet: 'مجموعة', rmSet: 'مجموعة', rmEx: 'شيل {n}', addEx: 'ضيف تمرين',
    saveW: 'احفظ التمرين', e_log: 'ضيف تمرين واحد على الأقل فيه مجموعة.', savedFor: 'اتحفظ في سجل {n}.', savedW: 'التمرين اتحفظ.',
    e_consent: 'العضو ده ما سمحلكش تسجّل تمارينه.', clearLog: 'ابدأ من الأول', wTitle: 'اسم التمرين (اختياري)', wTitlePh: 'مثلًا: يوم صدر', wNote: 'ملاحظة (اختياري)', wNotePh: 'كان عامل إزاي؟',
    exSearch: 'دوّر على تمرين', allParts: 'الكل', addOwn: 'ضيف "{n}"', exNone: 'مفيش تمرين بالاسم ده.',
    to: 'لـ', notStaff: 'إنت مش في قايمة فريق {g}.', staffRole: 'الفريق', myRole: 'وظيفتي', myShift: 'الشيفت بتاعي', noShift: 'لسه مفيش شيفت. اسأل المدير.',
    clockH: 'تسجيل حضور أو انصراف', clockedInTag: 'حاضر', clockedOutTag: 'انصرفت', clockedInAt: 'سجّلت حضور الساعة', clockedOutAt: 'سجّلت انصراف الساعة',
    clk1: 'افتح كاميرا الموبايل', clk2: 'صوّر الكود اللي على شاشة الريسبشن', clk3: 'وافق على الموقع لما يسألك', clkNote: 'الموقع بيتشاف بس في لحظة تسجيل الحضور أو الانصراف.',
    clientsH: 'المتدربين بتوعي', invite: 'ادعي', clientsEmpty: 'لسه مفيش متدربين. ادعي عضو، أو قوله يختارك من تبويب التمرين.',
    lastW: 'آخر تمرين {d}', noWYet: 'لسه مفيش تمارين', clientOnT: 'تقدر تسجّل تمارين {n} دلوقتي.', clientAsks: 'عايزك تسجّل تمارينه',
    inviteH: 'ادعي عضو', inviteP: 'هيوصله طلب في التطبيق. مفيش حاجة بتتشارك قبل ما يوافق.', inviteHint: 'العضو بيلاقيه في الشاشة الرئيسية في التطبيق، على كارت الاشتراك.',
    e_memno: 'اكتب رقم العضوية.', e_memnoNone: 'مفيش عضو شغّال بالرقم ده. راجعه مع العضو.',
    teamLater: 'الفريق هيظهر لما {g} تأكد اشتراكك.', trainLater: 'سجل تمارينك هيفتح لما {g} تأكد اشتراكك.', trainsTag: 'بيدرّب أعضاء',
    inviteBtn: 'ادعي', inviteSentT: 'الدعوة اتبعتت لـ {n}.', e_inviteDup: 'عندك ربط أو دعوة مع العضو ده.',
    logClient: 'سجّل تمرين {n}', clientHistEmpty: 'لسه مفيش تمارين. سجّل أول تمرين.',
    ckTitle: 'حضور الفريق', ckWorking: 'بنتأكد من الكود ومكانك…', ckNoTokH: 'صوّر الكود اللي في الديسك', ckNoTokP: 'الصفحة دي بتفتح لما تصوّر كود الفريق اللي على شاشة الريسبشن بكاميرا موبايلك.',
    ckSignIn: 'ادخل', ckNoAccP: 'راجع الرقم السري. أول مرة بالرقم ده على الموبايل ده؟ اعمل حسابك، والجيم بيربطه باسمك في قايمة الفريق.',
    ckAuthH: 'ادخل مرة واحدة', ckAuthP: 'رقمك والرقم السري، نفس اللي في تطبيق {g}. الموبايل هيفتكرك بعد كده.', ckRemember: 'محدش غيرك يقدر يسجّل بحسابك. ما تقولش الرقم السري لحد.', ckForgotP: 'اطلب رقم سري جديد من المدير أو الديسك. بيعملوه في ثواني.',
    ckLocGo: 'ابعت المكان وسجّل', ckLocH: 'مكانك، دلوقتي بس', ckLocP: '{g} بتتأكد إنك جوه الجيم وإنت بتسجّل حضور أو انصراف.',
    ckLoc1: 'بنشوف اللحظة دي بس. محدش بيتابعك.', ckLoc2: 'لما الموبايل يسألك، دوس سماح.',
    ckIn: 'اتسجّل حضورك', ckOut: 'اتسجّل انصرافك', ckLate: 'متأخر {n} دقيقة', ckNewDevice: 'موبايل جديد على حسابك. المدير هيأكد إنه بتاعك.',
    ckInNext: 'صوّر الكود تاني وإنت ماشي.', ckOutNext: 'ارتاح. نشوفك الشيفت الجاي.', ckScanAgain: 'صوّر الكود اللي على شاشة الريسبشن تاني.',
    ckExpH: 'الكود ده خلص', ckExpP: 'الكود اللي على الشاشة بيتغير كل 30 ثانية. صوّره تاني.',
    ckFarH: 'إنت مش في الجيم', ckFarP: 'سجّل من جوه {g}. لو إنت جوه، شغّل الموقع الدقيق وجرّب تاني.',
    ckLocOffH: 'الموقع مقفول', ckLocOffP: 'اسمح بالموقع للصفحة دي من إعدادات المتصفح، وجرّب تاني. بنشوفه في اللحظة دي بس.',
    ckLocFailH: 'معرفناش نحدد مكانك', ckLocFailP: 'قرّب من شباك أو شغّل الموقع الدقيق، وجرّب تاني.',
    ckNotStaffH: 'مش في قايمة الفريق', ckNotStaffP: 'الرقم ده مش في قايمة فريق {g}. اطلب من المدير يضيفه، أو ادخل برقم تاني.',
    ckSoonH: 'لسه مسجّل حالًا', ckSoonP: 'استنى دقيقتين قبل ما تسجّل تاني.', ckOtherNum: 'استخدم رقم تاني', ckFailH: 'معرفناش نسجّل',
    nInbox: 'الرسايل', nInboxN: 'الرسايل، {n} جديد', nInboxH: 'رسايل من {g}', nEmptyH: 'لسه مفيش حاجة هنا', nEmptyP: 'تذكيرات اشتراكك من {g} هتظهر هنا.',
    nOlder: 'اعرض الأقدم', nNew: 'جديد', nFrom: 'من {g}',
    cH: 'خليك على اطلاع', cP: '{g} ممكن تبعتلك كام رسالة مفيدة في التطبيق ده. إنت اللي بتختار، وتقدر تغيّر ده في أي وقت من صفحة أنا.',
    cRem: 'تذكيرات عن اشتراكي ومدفوعاتي', cRemH: 'قبل ما يخلص ولما يبقى في قسط مستحق. مش أكتر من كام رسالة في الأسبوع.',
    cOff: 'عروض وأخبار من {g}', cOffH: 'بس لما {g} يبقى عندها حاجة تستاهل.',
    pH: 'خليها توصلك كإشعارات', pP: 'هتظهر على الموبايل حتى لو التطبيق مقفول. بس اللي اخترته فوق.',
    pOn: 'شغّلها', pIsOn: 'الإشعارات شغالة على الموبايل ده.', pOffBtn: 'اقفلها على الموبايل ده', pDone: 'الإشعارات اشتغلت.', pOffDone: 'الإشعارات اتقفلت على الموبايل ده.',
    pDenied: 'الإشعارات مقفولة للتطبيق ده من إعدادات الموبايل. رسايلك هتفضل مستنياك في الجرس اللي فوق.',
    pNone: 'المتصفح ده مش بيعرض إشعارات. رسايلك هتستناك في الجرس اللي فوق.',
    pFail: 'معرفناش نشغّل الإشعارات. جرّب تاني بعدين.',
    pIosH: 'على الآيفون، ضيف التطبيق للشاشة الرئيسية الأول', pIos3: 'افتح {g} من الشاشة الرئيسية وشغّل الإشعارات',
    pIosP: 'لحد ما تعمل كده، رسايلك هتستناك في الجرس اللي فوق.', pAndH: 'نزّل التطبيق عشان الإشعارات توصلك أحسن',
    meNotif: 'الإشعارات', meNotifSub: 'التذكيرات والعروض والموبايل ده', nfWhat: 'اللي {g} ممكن تبعتهولك', nfPhone: 'الموبايل ده',
    nfRenewedNote: 'إيصال التجديد بيوصلك دايمًا، عشان تتأكد إنه اتسجل.',
  },
};

// Friendly text for every error code in the contract, plus the auth codes from lib/api.js.
export const ERR = {
  en: {
    not_auth: 'Your session ended. Sign in again.', not_owner: 'This is for the gym owner only.', not_member: 'You are not an active member of this gym yet.',
    not_found: 'We could not find that. It may have been removed.', bad_input: 'Something in what you entered is not right. Check it and try again.',
    slug_taken: 'That link name is taken.', slug_bad: 'That link name is not valid.', need_package: 'The gym needs at least one package first.', need_pay: 'The gym needs a payment method first.',
    before_needs_until: 'An offer price needs an end date.', limit: 'You sent 5 requests today. Try again tomorrow.', dup: 'You already have an open request with this person.',
    hidden: 'This person is not taking requests right now.', blocked: 'You cannot contact this person.', posts_off: 'The gym has member posts turned off.',
    expired: 'Your membership has ended. Renew to use this.', pending_exists: 'You already have a payment waiting for the gym to confirm.',
    account_exists: 'This number already has an account. Check the PIN, or ask your gym to reset it.', bad_login: 'The number or PIN is not right.',
    slow_down: 'Too many tries. Wait a minute and try again.', auth_failed: 'We could not sign you in. Try again.',
    offline: 'No internet. Check your connection and try again.', unknown: 'Something went wrong. Try again.',
    not_allowed: 'You do not have access to this.', pending_identity: 'The desk has to confirm it\'s you first.', far_away: 'You are not at the gym.',
    bad_token: 'This code is not valid. Scan the code on the reception screen again.', too_soon: 'You just did this. Wait 2 minutes.',
    not_staff: 'You are not on the team list of this gym.', consent_needed: 'The member has to accept first.', offline_only_online: 'This needs the internet.',
  },
  ar: {
    not_auth: 'الجلسة خلصت. ادخل تاني.', not_owner: 'ده لصاحب الجيم بس.', not_member: 'إنت لسه مش عضو شغّال في الجيم ده.',
    not_found: 'مش لاقيين ده. ممكن يكون اتمسح.', bad_input: 'في حاجة مش مظبوطة في اللي كتبته. راجعه وجرّب تاني.',
    slug_taken: 'اسم اللينك ده متاخد.', slug_bad: 'اسم اللينك ده مش مظبوط.', need_package: 'الجيم محتاجة باقة واحدة على الأقل الأول.', need_pay: 'الجيم محتاجة طريقة دفع الأول.',
    before_needs_until: 'سعر العرض محتاج تاريخ انتهاء.', limit: 'بعتّ 5 طلبات النهارده. جرّب بكرة.', dup: 'عندك طلب مفتوح مع الشخص ده.',
    hidden: 'الشخص ده مش بيستقبل طلبات دلوقتي.', blocked: 'مش هتقدر تتواصل مع الشخص ده.', posts_off: 'الجيم قافلة بوستات الأعضاء.',
    expired: 'اشتراكك خلص. جدّد عشان تستخدم ده.', pending_exists: 'عندك دفعة مستنية تأكيد الجيم.',
    account_exists: 'الرقم ده عليه حساب. راجع الرقم السري، أو اطلب من الجيم يظبطه.', bad_login: 'الرقم أو الرقم السري مش صح.',
    slow_down: 'محاولات كتير. استنى دقيقة وجرّب تاني.', auth_failed: 'معرفناش ندخّلك. جرّب تاني.',
    offline: 'مفيش نت. راجع الاتصال وجرّب تاني.', unknown: 'حصلت مشكلة. جرّب تاني.',
    not_allowed: 'مش مسموحلك بده.', pending_identity: 'الديسك لازم يأكد إنه إنت الأول.', far_away: 'إنت مش في الجيم.',
    bad_token: 'الكود ده مش صالح. صوّر الكود اللي على شاشة الريسبشن تاني.', too_soon: 'لسه عامل كده. استنى دقيقتين.',
    not_staff: 'إنت مش في قايمة فريق الجيم ده.', consent_needed: 'العضو لازم يوافق الأول.', offline_only_online: 'ده محتاج نت.',
  },
};

const LS = 'rf_lang';
function initialLang() {
  try { const s = localStorage.getItem(LS); if (s === 'ar' || s === 'en') return s; } catch (e) { /* private mode */ }
  const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'en'];
  return /^ar\b/i.test(langs[0] || '') ? 'ar' : 'en';
}
let cur = initialLang();
export const lang = () => cur;
export function setLang(l) {
  cur = l === 'ar' ? 'ar' : 'en';
  try { localStorage.setItem(LS, cur); } catch (e) { /* ignore */ }
  applyLang();
}
export function applyLang() {
  document.documentElement.lang = cur;
  document.documentElement.dir = cur === 'ar' ? 'rtl' : 'ltr';
}
const INTL = { payInsta: 'payBank', payInstaL: 'payBankL', instaTo: 'bankTo', refH: 'refHB' };
export function t(k, v) {
  if (k in INTL) { const c = (typeof window !== 'undefined' && window.rf && window.rf.country && window.rf.country()) || 'EG'; if (c !== 'EG') k = INTL[k]; }   // Egypt-only payment names elsewhere: generic words
  let s = T[cur][k];
  if (s == null) s = T.en[k];
  if (s == null) return k;
  if (v) for (const x in v) s = s.split('{' + x + '}').join(v[x] == null ? '' : String(v[x]));
  return s;
}
export const has = k => T.en[k] != null;
// Known key -> label; unknown value (older data, another client) -> shown as it is.
// Older or hand-made data may hold free text ("Build muscle", "Intermediate", "night") instead of a key.
const ALIAS = { x_: { beginner: 'new', intermediate: 'mid', advanced: 'adv', pro: 'pro', expert: 'pro' }, s_: { night: 'late', noon: 'afternoon' },
  g_: { build_muscle: 'muscle', muscle_gain: 'muscle', lose_fat: 'fat', fat_loss: 'fat', lose_weight: 'fat', weight_loss: 'fat', get_stronger: 'strength', stronger: 'strength', fitness: 'fit', get_fit: 'fit', general_fitness: 'fit' } };
export function keyOf(prefix, val) {
  if (val == null || val === '') return null;
  const v = String(val);
  if (has(prefix + v)) return v;
  const lc = v.trim().toLowerCase();
  if (ALIAS[prefix] && ALIAS[prefix][lc]) return ALIAS[prefix][lc];
  for (const k in T.en) if (k.startsWith(prefix) && (T.en[k].toLowerCase() === lc || T.ar[k] === v.trim())) return k.slice(prefix.length);
  return null;
}
export const label = (prefix, val) => {
  if (val == null || val === '') return '';
  if (prefix === 'x_' && has('lv_' + val)) return t('lv_' + val);      // v1.1 levels: beginner, intermediate, advanced
  const k = keyOf(prefix, val); return k ? t(prefix + k) : String(val);
};
export const L = (en, ar) => (cur === 'ar' ? (ar || en) : (en || ar)) || '';

export function errCode(e) {
  if (e && e.code) {
    // PostgREST answers "permission denied" (42501) when the request went out without a session
    // (signed out in another tab, refresh token gone): that is a lost session, not a generic failure.
    if (e.code === 'unknown' && e.raw && e.raw.code === '42501') return 'not_auth';
    if (e.code === 'unknown' || e.code === 'auth_failed') {
      const m = String((e.raw && e.raw.message) || '').toLowerCase();
      if ((typeof navigator !== 'undefined' && navigator.onLine === false) || m.includes('failed to fetch') || m.includes('networkerror') || m.includes('load failed')) return 'offline';
    }
    return e.code;
  }
  return 'unknown';
}
export function errText(e) { const c = errCode(e); return ERR[cur][c] || ERR[cur].unknown; }

const MON = {
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ar: ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'],
};
// Accepts 'YYYY-MM-DD' (a calendar date, no timezone shift) or a timestamp.
export function toDate(d) {
  if (d instanceof Date) return d;
  if (typeof d === 'number') return new Date(d < 1e12 ? d * 1000 : d);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || ''));
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  return new Date(d);
}
export function fdate(d) {
  const x = toDate(d);
  if (isNaN(x)) return '';
  const y = x.getFullYear() !== new Date().getFullYear() ? ' ' + x.getFullYear() : '';
  return x.getDate() + ' ' + MON[cur][x.getMonth()] + y;
}
export function ftime(d) {
  const x = toDate(d);
  if (isNaN(x)) return '';
  return String(x.getHours()).padStart(2, '0') + ':' + String(x.getMinutes()).padStart(2, '0');
}
export function ago(d) {
  const x = toDate(d);
  if (isNaN(x)) return '';
  const s = Math.max(0, (Date.now() - x.getTime()) / 1000);
  if (s < 60) return t('justNow');
  if (s < 3600) return t('agoM', { n: Math.floor(s / 60) });
  if (s < 86400) return t('agoH', { n: Math.floor(s / 3600) });
  if (s < 7 * 86400) return t('agoD', { n: Math.floor(s / 86400) });
  return fdate(x);
}
export function money(n, cur3) { return fmtMoney(n, cur3 || 'EGP', cur); }
// Arabic phone keyboards often type Arabic-Indic (٠١٢) or Persian (۰۱۲) digits and the Arabic decimal mark (٫).
// Every number a member types goes through this before it is checked or sent.
export const latin = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0)).replace(/[٫،]/g, '.');
// Counted words. Arabic: 1 and 2 have their own forms, 3 to 10 the plural, 11 and up the singular.
const AR_N = {
  set: ['مجموعة واحدة', 'مجموعتين', 'مجموعات', 'مجموعة'], ex: ['تمرين واحد', 'تمرينين', 'تمارين', 'تمرين'],
  day: ['يوم واحد', 'يومين', 'أيام', 'يوم'], visit: ['زيارة واحدة', 'زيارتين', 'زيارات', 'زيارة'], sec: ['ثانية', 'ثانيتين', 'ثواني', 'ثانية'],
};
const EN_N = { set: 'setsN', ex: 'exN', day: 'daysN', visit: 'visitsN' };
export function count(kind, n) {
  n = Number(n) || 0;
  if (cur !== 'ar' || !AR_N[kind]) return n === 1 ? '1 ' + { set: 'set', ex: 'exercise', day: 'day', visit: 'visit' }[kind] : t(EN_N[kind], { n });
  const f = AR_N[kind];
  return n === 1 ? f[0] : n === 2 ? f[1] : n >= 3 && n <= 10 ? n + ' ' + f[2] : n + ' ' + f[3];
}
export function months(n) {
  n = Number(n) || 0;
  if (cur === 'ar') return n === 1 ? 'شهر' : n === 2 ? 'شهرين' : n <= 10 ? n + ' شهور' : n + ' شهر';
  return n === 1 ? t('month1') : t('monthN', { n });
}
const localISO = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
export function dayLabel(iso) {
  const x = toDate(iso);
  if (isNaN(x)) return String(iso || '');
  const now = new Date();
  const tm = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (localISO(x) === localISO(now)) return t('today');
  if (localISO(x) === localISO(tm)) return t('tomorrow');
  return t('d' + x.getDay()) + ' ' + fdate(x);
}
export { localISO };
// A request slot is '<YYYY-MM-DD>:<time key>' (for example 2026-11-16:evening). Anything else is shown as it is.
export function slotLabel(slot) {
  const m = /^(\d{4}-\d{2}-\d{2}):([a-z]+)$/.exec(String(slot || ''));
  if (!m) return label('s_', slot);
  return dayLabel(m[1]) + ' · ' + label('s_', m[2]);
}
