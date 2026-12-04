// ---------------------------------------------------------------------------
// English — the source language.
//
// EVERY key is authored here first. `rw.ts` and `fr.ts` are typed as
// `Record<TranslationKey, string>`, so adding a key here and forgetting the
// other two is a COMPILE ERROR, not a runtime fallback nobody notices. That is
// the mechanism that keeps future features translatable rather than
// accidentally English-only.
//
// Conventions:
//  - Keys are `area.thing`, lower-case, dot-separated. The area is the screen or
//    the shared concern, never the component name — components get renamed.
//  - `{placeholder}` interpolation. Never build a sentence by concatenating
//    translated fragments: word order differs between these three languages and
//    a sentence assembled from parts is untranslatable by construction.
//  - Terms of art that are the SAME in operational use across all three
//    languages — INTERPOL, NISS, RIB — are not translated, and neither is the
//    product name Sentinel.
// ---------------------------------------------------------------------------

export const en = {
  // ── Language switching ───────────────────────────────────────────────────
  'lang.label': 'Language',
  'lang.change': 'Change language',
  'lang.current': 'Current language: {name}',

  // ── Global chrome ────────────────────────────────────────────────────────
  'app.name': 'National Intelligence Platform',
  'app.short': 'Sentinel',
  'app.owner': 'Republic of Rwanda',
  'header.search': 'Search',
  'header.searchPlaceholder': 'Search people, cases, references…',
  'header.notifications': 'Notifications',
  'header.notificationsUnknown': 'Alerts unavailable',
  'header.openMenu': 'Open menu',
  'header.profile': 'Profile',
  'header.settings': 'Settings',
  'header.signOut': 'Sign out',
  'header.theme': 'Theme',

  // ── Sidebar ──────────────────────────────────────────────────────────────
  'nav.dashboard': 'Dashboard',
  'nav.suspects': 'Suspects',
  'nav.approvals': 'Approvals',
  'nav.fieldIncidents': 'Field Incidents',
  'nav.crimeMapping': 'Crime Mapping',
  'nav.alerts': 'Alerts',
  'nav.cases': 'Cases',
  'nav.desertions': 'Desertions',
  'nav.auditLog': 'Audit Log',
  'nav.backupRecovery': 'Backup & Recovery',
  'nav.wantedPersons': 'Wanted Persons',
  'nav.warrants': 'Warrants',
  'nav.patrolMap': 'Patrol Map',
  'nav.transit': 'Transit',
  'nav.convocations': 'Convocations',
  'nav.analysts': 'Analysts',
  'nav.idVerification': 'ID Verification',
  'nav.borderMap': 'Border Map',
  'nav.inmates': 'Inmates',
  'nav.custodyRecords': 'Custody Records',
  'nav.custodyEvents': 'Custody Events',
  'nav.registerSubject': 'Register Subject',
  'nav.personCheck': 'Person Check',
  'nav.fileReport': 'File a Report',
  'nav.myReports': 'My Reports',
  'nav.myVillage': 'My Village',
  'nav.activityLog': 'Activity Log',
  'nav.sessionActive': 'SESSION ACTIVE',
  'nav.timeout': '{minutes} min timeout',

  'nav.backToDashboard': 'Back to Dashboard',
  'nav.myProfile': 'My Profile',
  'nav.accountSettings': 'Settings',
  'institution.account': 'My Account',

  'nav.systemHealth': 'System Health',
  'nav.liveActivity': 'Live Activity',
  'nav.userManagement': 'User Management',
  // Delegated account administration. Shown to an institution leader only when a
  // system administrator has switched delegation on for their service.
  'nav.teamAccounts': 'Team Accounts',
  'nav.accountDelegation': 'Account Delegation',
  'nav.accessRequests': 'Access Requests',
  'nav.securityIds': 'Security / IDS',
  'nav.analytics': 'Analytics',
  'nav.systemControls': 'System Controls',
  'nav.policies': 'Policies',

  // ── Institutions ─────────────────────────────────────────────────────────
  'institution.niss': 'NISS — National Intelligence',
  'institution.rnp': 'RNP — Rwanda National Police',
  'institution.rib': 'RIB — Investigation Bureau',
  'institution.rdf': 'RDF — Defence Force Border',
  'institution.rcs': 'RCS — Correctional Service',
  'institution.patrol': 'Village Leader Portal',
  'institution.interpol': 'INTERPOL — International Liaison',
  'institution.admin': 'Sentinel — System Administration',
  'institution.intelligence': '{institution} — Intelligence',

  // ── Common actions ───────────────────────────────────────────────────────
  'action.save': 'Save',
  'action.cancel': 'Cancel',
  'action.close': 'Close',
  'action.confirm': 'Confirm',
  'action.submit': 'Submit',
  'action.refresh': 'Refresh',
  'action.retry': 'Try again',
  'action.search': 'Search',
  'action.view': 'View',
  'action.edit': 'Edit',
  'action.delete': 'Delete',
  'action.approve': 'Approve',
  'action.reject': 'Reject',
  'action.download': 'Download',
  'action.export': 'Export',
  'action.previous': 'Previous',
  'action.next': 'Next',
  'action.back': 'Back',
  'action.clear': 'Clear',
  'action.apply': 'Apply',
  'action.showMore': 'Show more',
  'action.showLess': 'Show less',

  // ── Common states ────────────────────────────────────────────────────────
  'state.loading': 'Loading…',
  'state.saving': 'Saving…',
  'state.noResults': 'No results',
  'state.empty': 'Nothing recorded',
  'state.error': 'Something went wrong',
  'state.required': 'Required',
  'state.optional': 'Optional',
  'state.unknown': 'Unknown',
  'state.none': 'None',
  'state.yes': 'Yes',
  'state.no': 'No',
  'state.page': 'Page {page} of {total}',
  'state.restricted': 'Restricted',
  'state.restrictedCount': '{count} restricted',

  // ── Record status ────────────────────────────────────────────────────────
  'status.active': 'Active',
  'status.wanted': 'Wanted',
  'status.arrested': 'Arrested',
  'status.inCustody': 'In custody',
  'status.convicted': 'Convicted',
  'status.released': 'Released',
  'status.deceased': 'Deceased',
  'status.cleared': 'Cleared',
  'status.interpolFlagged': 'INTERPOL flagged',
  'status.pending': 'Pending',
  'status.approved': 'Approved',
  'status.rejected': 'Rejected',
  'status.withdrawn': 'Withdrawn',

  // ── Severity ─────────────────────────────────────────────────────────────
  'severity.critical': 'Critical',
  'severity.high': 'High',
  'severity.medium': 'Medium',
  'severity.low': 'Low',

  // ── Clearance ────────────────────────────────────────────────────────────
  'clearance.topSecret': 'Top secret',
  'clearance.secret': 'Secret',
  'clearance.confidential': 'Confidential',
  'clearance.unclassified': 'Unclassified',

  'settings.title': 'Settings',
  'settings.subtitle': 'Preferences for your account on this system.',
  'settings.appearance': 'Appearance',
  'settings.language': 'Language',
  'settings.languageHint': 'Choose the language this system speaks to you in. English is the primary language; anything not yet translated falls back to it.',
  'settings.languageSaved': 'Saved for your account on this device, and applied the moment you choose it.',

  // ── Password ─────────────────────────────────────────────────────────────
  // This is where the welcome letter sends every new operator, so the copy has
  // to make sense to someone who has just signed in for the first time.
  'settings.password': 'Password',
  'settings.passwordHint': 'If you signed in with the temporary password you were e-mailed, replace it here. Until you do, it is not a secret — the administrator who opened your account knows it too.',
  'settings.currentPassword': 'Current password',
  'settings.newPassword': 'New password',
  'settings.confirmPassword': 'Repeat the new password',
  'settings.passwordRule': 'At least 8 characters, and not the temporary one you were sent.',
  'settings.passwordSubmit': 'Change password',
  'settings.passwordWorking': 'Changing your password…',
  'settings.passwordChanged': 'Your password has been changed. You are still signed in here; every other device was signed out.',
  'settings.passwordMismatch': 'The two new passwords do not match.',
  'settings.passwordTooShort': 'Your new password must be at least 8 characters.',
  'settings.passwordNotified': 'A confirmation has been e-mailed to you. If a change you did not make is ever reported to you that way, contact your administrator at once.',

  // ── Account administration ───────────────────────────────────────────────
  // Only the credential-delivery copy is translated here; the rest of the
  // administration portal is still English-only. Mixed on purpose — new copy
  // goes through t() so the untranslated surface can only shrink.
  'adminUsers.emailLabel': 'Email — credentials go here',
  'adminUsers.initialPassword': 'Initial password',
  'adminUsers.initialPasswordValue': 'temporary — e-mailed to them',
  'adminUsers.createHint': 'The operator is e-mailed their badge number and temporary password, and asked to replace it under Settings. The account starts active with policies unaccepted — they meet the policy gate on first sign-in.',
  'adminUsers.resetPlaceholder': 'Leave blank for the temporary password',
  'adminUsers.resetSendsTyped': 'They receive the password you typed.',
  'adminUsers.resetSendsTemporary': 'They receive the standard temporary password.',
  'adminUsers.resetNoEmail': 'Password reset · sessions revoked · no e-mail was sent, so give them the new password yourself',
  // Whole sentences, not fragments joined at runtime: word order differs across
  // these three languages, so a message assembled from pieces is untranslatable.
  'adminUsers.createdEmailed': 'Created {name} · {badge} — their temporary password was e-mailed to {email}.',
  'adminUsers.createdNotEmailed': 'Warning: created {name} · {badge}, but delivery to {email} was not confirmed. Give them badge {badge} and password {password} yourself, and tell them to change it after signing in.',
  'adminUsers.createdNotEmailedOwn': 'Warning: created {name} · {badge}, but delivery to {email} was not confirmed. Give them badge {badge} and the password you chose yourself, and tell them to change it after signing in.',

  // ── Sign in ──────────────────────────────────────────────────────────────
  'login.title': 'Restricted access',
  'login.subtitle': 'Authorized personnel only',
  'login.badge': 'Badge number',
  'login.badgePlaceholder': 'e.g. RIB-INV-001',
  'login.password': 'Password',
  'login.submit': 'Sign in',
  'login.signingIn': 'Signing in…',
  'login.required': 'Badge number and password are required',
  'login.failed': 'Authentication failed — invalid credentials',
  'login.granted': 'Access granted — {name}',

  // Shown when the request never reached the backend. Saying "invalid credentials"
  // here sent operators looking for a password problem that did not exist.
  'login.unreachable': 'Cannot reach the server — your credentials were not checked. The backend may still be starting.',
  'login.timeout': 'The server did not respond in time — your credentials were not checked. It may still be starting.',
  'login.offline': 'No network connection — your credentials were not checked.',
  'login.starting': 'Backend is starting — sign-in will be available in a moment…',
  'login.systemStarting': 'SYSTEM STARTING',

  // ── The flow diagram beside the sign-in form ──
  // One word per stage. These are stages of the same pipeline, not a feature
  // list: the point is that an operator grasps what the system is for in one
  // glance, without reading. Keep them single words wherever the language
  // allows — a stage that wraps to two lines breaks the shape.
  'login.terminalLabel': 'Secure access terminal',
  'login.appearanceLabel': 'Language & appearance',
  'login.legalNotice': 'All access is logged and permanently audited',
  'login.showPassword': 'Show password',
  'login.hidePassword': 'Hide password',
  'login.flowTitle': 'From community to case',
  'login.flowCommunity': 'Community',
  'login.flowInformation': 'Information',
  'login.flowIntelligence': 'Intelligence',
  'login.flowEarlyWarning': 'Early warning',
  'login.flowPrevention': 'Prevention',
  'login.flowInvestigation': 'Investigation',
  'login.passwordPlaceholder': 'Enter secure password',
  'login.authenticate': 'Authenticate',
  'login.authenticating': 'Authenticating…',
  'login.systemOnline': 'SYSTEM ONLINE',
  'login.restrictedBanner': 'Restricted · Authorized Personnel Only',

  // ── Forgotten password ───────────────────────────────────────────────────
  // The link says "request a reset", never "reset your password": the operator
  // gets neither a link nor a new password out of this, and a label that
  // promised one would make the wait feel like a fault. Everything below is
  // written to set that expectation before the form is even filled in.
  'login.forgotPassword': 'Forgotten your password?',
  'forgotPassword.title': 'Request a password reset',
  'forgotPassword.subtitle': 'Your request goes to a system administrator',
  // The explanation the user asked to be shown before the form. Stated as a
  // consequence ("nobody can reset it from this screen") rather than as an
  // apology, because the restriction is the security property, not a limitation.
  'forgotPassword.explainer': 'Nobody can reset a password from this screen — not you, and not anyone who has taken your badge number. What this form does is send a request to a system administrator, who will confirm who you are before touching your account.',
  'forgotPassword.verifyNotice': 'An administrator will telephone you on the number you give below. Have your institution ID to hand. No password is sent by e-mail as a result of this request.',
  'forgotPassword.fullName': 'Full name',
  'forgotPassword.fullNamePlaceholder': 'As it appears on your institution ID',
  'forgotPassword.institution': 'Institution',
  'forgotPassword.institutionPlaceholder': 'e.g. Rwanda Investigation Bureau',
  'forgotPassword.badge': 'Badge number',
  'forgotPassword.badgePlaceholder': 'e.g. RIB-INV-001',
  'forgotPassword.email': 'E-mail address',
  'forgotPassword.emailPlaceholder': 'The address your account was opened with',
  'forgotPassword.phone': 'Phone number',
  'forgotPassword.phonePlaceholder': 'e.g. +250 788 000 000',
  'forgotPassword.phoneHint': 'The administrator calls this number to verify you. Give one you can answer.',
  'forgotPassword.send': 'Send request',
  'forgotPassword.sending': 'Sending…',
  'forgotPassword.cancel': 'Cancel',
  'forgotPassword.close': 'Close',
  'forgotPassword.required': 'Every field is required — the administrator needs all of it to identify you.',
  'forgotPassword.invalidEmail': 'That does not look like an e-mail address.',
  // The failure path. Deliberately does NOT tell the operator to try again in a
  // loop: a second press files nothing new, and this screen must not teach a
  // habit that looks like flooding.
  'forgotPassword.failed': 'The request could not be sent — the server did not respond. Contact your system administrator or supervisor directly.',
  'forgotPassword.sentTitle': 'Request sent',

  // ── Access requests (administration console) ─────────────────────────────
  'accessRequests.title': 'Access requests',
  'accessRequests.subtitle': 'People who say they are locked out. Verify by telephone before resetting anything.',
  // The standing warning above the table. The whole screen is untrusted input,
  // and an administrator who forgets that once is the failure this queue exists
  // to make impossible.
  'accessRequests.trustWarning': 'Everything on this screen was typed by somebody the system could not identify. Treat it as a claim, never as a fact — the two "on record" columns are the only findings the server made itself.',
  'accessRequests.loading': 'Loading requests…',
  'accessRequests.loadFailed': 'Could not load the queue.',
  'accessRequests.empty': 'No outstanding requests.',
  'accessRequests.emptyHint': 'Requests filed from the sign-in screen appear here.',
  'accessRequests.pendingCount': '{count} awaiting review',
  'accessRequests.showReviewed': 'Include reviewed',
  'accessRequests.hideReviewed': 'Outstanding only',
  'accessRequests.refresh': 'Refresh',

  'accessRequests.claimed': 'What they typed',
  'accessRequests.findings': 'What the server found',
  'accessRequests.badgeOnRecord': 'Badge exists',
  'accessRequests.badgeMissing': 'No such badge',
  'accessRequests.emailMatches': 'E-mail matches file',
  'accessRequests.emailMismatch': 'E-mail differs from file',
  'accessRequests.accountName': 'Name on account: {name}',
  'accessRequests.requestedAt': 'Received {when}',
  'accessRequests.fromAddress': 'from {ip}',

  // The three verdict banners on a row, matching the letter the administrator
  // was e-mailed. Worded so the dangerous case cannot be skim-read as routine.
  'accessRequests.riskNoBadge': 'No account holds this badge. Nothing can be reset. Repeated requests like this are somebody guessing at your badge numbers.',
  'accessRequests.riskEmailMismatch': 'The badge is real but the address given is not the one on file. This is what an account takeover attempt looks like. Do not write to the address above — reach the officer on a number your institution already holds.',
  'accessRequests.riskOk': 'Badge and address both match the account. Still not proof of identity: ring the officer on a number you hold independently of this request before resetting.',

  'accessRequests.openAccount': 'Open account',
  'accessRequests.markHandled': 'Mark handled',
  'accessRequests.dismiss': 'Dismiss',
  'accessRequests.notePlaceholder': 'Optional note — who you spoke to, and how you verified them',
  // Said next to the buttons because one of them sits a short distance from the
  // control that really does reset a credential.
  'accessRequests.noResetNotice': 'Neither button changes a password. Reset the credential from User Management once you have verified the person.',
  'accessRequests.handledToast': 'Marked as handled. No password was changed.',
  'accessRequests.dismissedToast': 'Dismissed. No password was changed.',
  'accessRequests.reviewFailed': 'Could not update that request.',
  'accessRequests.reviewedBy': 'Reviewed by {name} {when}',
  'accessRequests.statusPending': 'Awaiting review',
  'accessRequests.statusHandled': 'Handled',
  'accessRequests.statusDismissed': 'Dismissed',

  // ── Dashboard ────────────────────────────────────────────────────────────
  'dashboard.loading': 'Loading your dashboard…',
  'dashboard.loadFailed': 'Could not load your dashboard.',
  'dashboard.previousSignIn': 'Previous sign-in {when}',
  'dashboard.accountOpened': 'account opened {date}',
  'dashboard.clearanceLine': '{badge} · {role} · {institution} · {clearance} clearance',

  'dashboard.myRecord': 'My record',
  'dashboard.myRecordHint': 'Counts of what this account has personally entered or is responsible for.',
  'dashboard.suspectsRegistered': 'Suspects registered',
  'dashboard.casesLed': 'Cases led',
  'dashboard.casesStillOpen': '{count} still open',
  'dashboard.reportsFiled': 'Field reports filed',
  'dashboard.eventsRecorded': 'Intelligence events',
  'dashboard.actions30d': 'Actions (30 days)',
  'dashboard.auditedActivity': 'Audited activity',
  'dashboard.amendmentsToReview': 'Amendments to review',
  'dashboard.waitingOnYou': 'Waiting on you',
  'dashboard.queueClear': 'Queue clear',
  'dashboard.myAmendmentsPending': 'My amendments pending',
  'dashboard.awaitingSupervisor': 'Awaiting a supervisor',

  'dashboard.activityTitle': 'Activity, last 14 days',
  'dashboard.activityHint': "Your audited actions against your institution's.",
  'dashboard.activityEmpty': 'No audited activity in the last fourteen days.',
  'dashboard.seriesMine': 'Mine',
  'dashboard.seriesInstitution': '{institution} total',

  'dashboard.alertsBySeverity': 'Alerts by severity',
  'dashboard.alertsBySeverityHint': 'Unread and open across the system.',
  'dashboard.unread': 'unread',
  'dashboard.records': 'records',

  'dashboard.systemOverview': 'System overview',
  'dashboard.systemOverviewHint': 'The whole register. Person counts show only records your {clearance} clearance permits.',
  'dashboard.suspectsOnRegister': 'Suspects on register',
  'dashboard.wanted': 'Wanted',
  'dashboard.inCustody': 'In custody',
  'dashboard.cases': 'Cases',
  'dashboard.casesOpen': '{count} open',
  'dashboard.activeWarrants': 'Active warrants',
  'dashboard.criticalAlerts': 'Critical alerts',

  'dashboard.casesByStatus': 'Cases by status',
  'dashboard.casesByStatusHint': 'Every case file in the system.',
  'dashboard.suspectsByStatus': 'Suspects by status',
  'dashboard.suspectsByStatusHint': 'Register records you may see.',
  'dashboard.byInstitution': 'Register by owning institution',
  'dashboard.byInstitutionHint': "Which service holds each person's file.",

  // ── What each counter actually counts ────────────────────────────────────
  //
  // Shown on hover and on the info dot. These are for the reader who does not
  // already know the domain — a duty officer covering a shift, not the analyst
  // who specified the tile. Say what was counted and what it excludes; never
  // restate the label, and never explain it in terms of another label.
  'dashboard.descSuspectsRegistered': 'People you personally added to the national register. Records you only opened or edited are not counted here.',
  'dashboard.descCasesLed': 'Investigations where you are the named lead officer. A case you assist on is counted against whoever leads it, not you.',
  'dashboard.descReportsFiled': 'Field incident reports you have submitted — what you saw and recorded on the ground.',
  'dashboard.descEventsRecorded': 'Single pieces of intelligence you logged: a sighting, a meeting, a telephone number, a vehicle.',
  'dashboard.descActions30d': 'Everything you have done in the system over the last thirty days. Every action is written to the audit log and can be traced back to you.',
  'dashboard.descAmendmentsToReview': 'Changes other officers made to suspect records that need your approval before they take effect. Nobody edits the register unsupervised.',
  'dashboard.descMyAmendmentsPending': 'Changes you made to suspect records that a supervisor has not approved yet. They are not live on the register until approved.',
  'dashboard.descSuspectsOnRegister': 'Everyone on the national register that your clearance permits you to see. A higher clearance would show a larger number.',
  'dashboard.descWanted': 'People with an active order out for their arrest. Treat any encounter with one of them as urgent.',
  'dashboard.descInCustody': 'People currently held in a police cell or a correctional facility. Anyone released or transferred out has already left this figure.',
  'dashboard.descCases': 'Every investigation file across all institutions, not only your own and not only the open ones.',
  'dashboard.descActiveWarrants': 'Court-issued warrants still in force. Expired and executed warrants are not counted.',
  'dashboard.descCriticalAlerts': 'Alerts marked critical that nobody has read yet. These are the ones that need attention now.',


  // ── Suspect register ─────────────────────────────────────────────────────
  'suspects.title': 'Suspect register',
  'suspects.subtitle': '{count} records your {clearance} clearance permits. Records you registered can be amended, with approval.',
  'suspects.searchPlaceholder': 'Search by name…',
  'suspects.filterAll': 'All',
  'suspects.colName': 'Name',
  'suspects.colReference': 'File reference',
  'suspects.colStatus': 'Status',
  'suspects.colThreat': 'Threat',
  'suspects.colHeldBy': 'Held by',
  'suspects.colClassification': 'Classification',
  'suspects.colUpdated': 'Last updated',
  'suspects.colActions': 'Actions',
  'suspects.add': 'Add suspect',
  'suspects.amend': 'Amend',
  'suspects.amendmentPending': 'amendment pending',
  'suspects.loadFailed': 'Could not load the register.',
  'suspects.noneMatch': 'No records match this filter.',
  'suspects.myPending': '{count} of your amendments are awaiting approval',
  'suspects.amendNotice': 'You may amend records you registered. Amendments do not take effect until a supervising officer of the owning institution approves them, and every change is recorded with your name, the time and your stated reason.',
  'suspects.threatLevel': 'Threat level {level} of 5',

  // ── Crime mapping ────────────────────────────────────────────────────────
  'intel.title': 'Crime Mapping — Investigation Workspace',
  'intel.subtitle': 'Search across every institution, follow the connections, and see where and when they happened.',
  'intel.savedReports': 'Saved reports',
  'intel.generateReport': 'Generate intelligence report',
  'intel.viewWorkspace': 'Workspace',
  'intel.viewGraph': 'Graph',
  'intel.viewMap': 'Map',
  'intel.viewTimeline': 'Timeline',
  'intel.searchPrompt': 'Search for a person, case, telephone, National ID, vehicle or location to begin.',
  'intel.building': 'Building the intelligence graph…',
  'intel.reportsTitle': 'Intelligence Reports',
  'intel.reportsSubtitle': 'Signed intelligence products generated from the investigation workspace.',
  'intel.backToWorkspace': 'Back to the investigation workspace',

  // ── Alerts ───────────────────────────────────────────────────────────────
  'alerts.title': 'Alerts',
  'alerts.count': '{count} alerts',
  'alerts.countOne': '1 alert',
  'alerts.markRead': 'Mark as read',
  'alerts.none': 'No alerts',

  // The four alert screens — RIB, RNP, RCS and the village leaders' — are the
  // same screen with different headers, so the counters, filters, empty states
  // and failure messages are keyed once and shared.
  'alerts.live': 'live 30s',
  'alerts.searchPlaceholder': 'Search title, message or suspect…',
  'alerts.loading': 'Loading alerts…',
  'alerts.total': 'Total Alerts',
  'alerts.critical': 'Critical',
  'alerts.unread': 'Unread',
  'alerts.actionRequired': 'Action Required',
  'alerts.subAllRecords': 'All alert records',
  'alerts.subImmediate': 'Immediate response',
  'alerts.subImmediateAction': 'Immediate action required',
  'alerts.subPendingReview': 'Pending review',
  'alerts.subAwaitingReview': 'Awaiting review',
  'alerts.subNeedsResponse': 'Needs response',
  'alerts.subPendingResponse': 'Pending response',
  'alerts.subHighestPriority': 'Highest priority',
  'alerts.subCommunityLevel': 'Community-level',
  'alerts.descTotal': 'Every alert your service has received, including the ones already read and resolved. The three figures beside it are all parts of this one.',
  'alerts.descCritical': 'Alerts at the highest severity — a threat to life, or an escape in progress. These are meant to be acted on now, not added to a queue.',
  'alerts.descUnread': 'Alerts nobody in your service has opened yet. Unread does not mean unimportant — a critical alert sits here until someone reads it.',
  'alerts.descAction': 'Alerts that ask your service to do something and report back, rather than simply be aware of it. They stay open until someone responds.',
  'alerts.descActiveCommunity': 'Alerts still open for your community. An alert stays active until somebody resolves it — reading it is not the same as closing it.',
  'alerts.descUnreadCommunity': 'Alerts nobody in your area has opened yet. If this number is not zero, something is waiting that no one has looked at.',
  'alerts.descActionCommunity': 'Alerts that ask you to do something rather than simply be aware of it — go somewhere, confirm something, or report back.',
  'alerts.filterUnreadOnly': 'Unread only',
  'alerts.filterActionOnly': 'Action Required Only',
  'alerts.filterRequiresAction': 'Requires Action',
  'alerts.badgeActionRequired': 'Action Required',
  'alerts.acknowledged': 'Acknowledged',
  'alerts.acknowledge': 'Acknowledge this alert',
  'alerts.markUnread': 'Mark Unread',
  'alerts.showFullDetail': 'Show full detail',
  'alerts.showLess': 'Show less',
  'alerts.emptyNoneFor': 'No alerts have been raised for {institution}.',
  'alerts.emptyNoneYours': 'No alerts have been raised for your institution.',
  'alerts.emptyFiltered': 'No alerts match the current filters.',
  'alerts.emptyNoneActive': 'No active alerts at this time.',
  'alerts.loadFailed': 'Could not load alerts.',
  'alerts.refreshFailed': 'Could not refresh alerts.',
  'alerts.ackFailed': 'Could not acknowledge the alert.',
  'alerts.markFailed': 'Could not mark that alert as read.',
  'alerts.titleCustody': 'Custody Alerts',
  'alerts.titleActive': 'Active Alerts',
  'alerts.subtitleRcs': 'Rwanda Correctional Service — Security Alerts',
  'alerts.escapeTitle': 'Escape Alerting',
  'alerts.escapeBody': 'Setting an inmate’s custody status to ESCAPED writes the escape timestamp to the custody record and raises a critical alert. RFID wristband gate detection is not yet connected — escapes are reported by an officer until it is.',
  'alerts.patrolNotice': 'As a patrol officer, you receive community-level alerts. Critical operational details are managed by RNP command. If you observe a situation requiring escalation, submit an officer report immediately.',

  // ── Glossary ─────────────────────────────────────────────────────────────
  //
  // What every code in the system means, in plain language. These are the
  // tooltips on the status badges, and they are read by people who were never
  // trained on the vocabulary — duty officers, village leaders, prison staff.
  //
  // Two rules, and they matter more here than anywhere else in this file:
  // never explain a term using another term from the same set, and never state
  // or imply guilt. A threat rating is about handling someone safely; a
  // classification is about who may read a file; neither is a verdict.
  'glossary.caseStatus.open': 'The file has been opened and the investigation has not started in earnest yet.',
  'glossary.caseStatus.investigating': 'Officers are actively working the case and gathering evidence.',
  'glossary.caseStatus.prosecution': 'The investigation is finished and the file has gone to the prosecutor or the court. The decision now rests with them, not with your unit.',
  'glossary.caseStatus.closed': 'The case has reached an ending. Closed does not mean a conviction was obtained — a withdrawal or an acquittal closes a file too.',
  'glossary.caseStatus.cold': 'Work has stopped for want of evidence or leads. The file is not closed and can be reopened if something new arrives.',

  'glossary.classification.topSecret': 'The most restricted level. Only the highest clearance may open it, and every time someone does it is recorded against their name.',
  'glossary.classification.secret': 'Restricted. Requires secret clearance or above; opening it is recorded.',
  'glossary.classification.confidential': 'Restricted to cleared staff. Not to be discussed or shared outside the service.',
  'glossary.classification.unclassified': 'No clearance restriction. It is still an official record and still subject to the audit log.',

  'glossary.suspect.wanted': 'There is a live order to arrest this person. Treat any encounter as urgent and call it in.',
  'glossary.suspect.active': 'This person is being watched. There is an open interest in them and no order to detain them.',
  'glossary.suspect.arrested': 'Taken into custody recently. Being arrested is not a conviction.',
  'glossary.suspect.inCustody': 'Currently held in a police cell or a correctional facility.',
  'glossary.suspect.convicted': 'Found guilty by a court and sentenced.',
  'glossary.suspect.released': 'No longer held. The record is kept as history.',
  'glossary.suspect.deceased': 'Died while the record was open. Kept for the record only.',
  'glossary.suspect.cleared': 'Looked into and found to have no case to answer. Treat this person as any other member of the public.',
  'glossary.suspect.interpol': 'Sought internationally through INTERPOL. A notice is a request from another country — it is not itself an arrest warrant in Rwanda.',

  'glossary.custody.preTrial': 'Held while the case is still before the court. No verdict has been reached, so in law this person is not convicted of anything.',
  'glossary.custody.sentenced': 'Convicted by a court and serving the sentence it handed down.',
  'glossary.custody.released': 'No longer in custody. The record is kept as history.',
  'glossary.custody.transferred': 'Moved to another facility, which now holds the person and is responsible for them.',
  'glossary.custody.escaped': 'Left custody without authorisation and has not been recovered. Report any sighting immediately.',
  'glossary.custody.deceased': 'Died while the record was open. The file no longer describes anyone in custody.',

  'glossary.threat.1': 'Minimal. Handled normally, with no special escort or supervision.',
  'glossary.threat.2': 'Low. Routine handling with ordinary care; nothing on file suggests a raised risk.',
  'glossary.threat.3': 'Medium. Handle with care and do not move this person alone.',
  'glossary.threat.4': 'High. Escorted movement only. This is about safe handling, not a second sentence.',
  'glossary.threat.5': 'Critical. Never approach or move this person without the escort your unit requires.',
  'glossary.threat.unrated': 'Nobody has rated how this person must be approached. Treat that as unknown, not as safe.',

  'glossary.severity.critical': 'Act now. An immediate danger to life, or an escape in progress.',
  'glossary.severity.high': 'Deal with this ahead of routine work, but it is not a drop-everything emergency.',
  'glossary.severity.medium': 'Handle in the ordinary course of the shift.',
  'glossary.severity.low': 'For your awareness. Nothing is being asked of you.',

  'glossary.transit.planned': 'Recorded in advance. The journey has not started.',
  'glossary.transit.inTransit': 'Under way and not yet logged as arrived. Some of these are simply arrivals nobody has closed off.',
  'glossary.transit.arrived': 'The journey finished and somebody recorded the arrival.',
  'glossary.transit.aborted': 'Called off before it finished. The reason should be on the record.',

  'glossary.convocation.issued': 'The summons has been sent and the date has not passed yet.',
  'glossary.convocation.nonCompliant': 'The date has passed and the person did not come in.',
  'glossary.convocation.complied': 'The person came in as summoned. That settles the summons; it says nothing about the outcome.',
  'glossary.convocation.escalated': 'Turned into a full investigation file — usually because the person did not come, or what they said opened a new line of enquiry.',
  'glossary.convocation.cleared': 'Looked into and dropped. The record was erased because the person had no case to answer.',

  'glossary.warrant.critical': 'The court asked for immediate execution, usually because the person is violent or likely to flee.',
  'glossary.warrant.high': 'Execute ahead of routine warrants, without dropping what you are doing.',
  'glossary.warrant.medium': 'Execute in the ordinary course of work.',
  'glossary.warrant.low': 'No urgency attached. Execute when the opportunity arises.',

  'glossary.clearance.topSecret': 'May open files at every classification, including the most restricted.',
  'glossary.clearance.secret': 'May open secret, confidential and unclassified files.',
  'glossary.clearance.confidential': 'May open confidential and unclassified files.',
  'glossary.clearance.unclassified': 'May open unrestricted files only.',

  // ── Alert cards ──────────────────────────────────────────────────────────
  // Assembled into one sentence by lib/alertUtils.describeAlertCard. Kept as
  // whole clauses rather than words, because word order differs between these
  // three languages and a sentence built from fragments is untranslatable.
  'alertCard.what': 'One alert raised somewhere in the system and routed to your service.',
  'alertCard.action': 'This one asks your service to do something and report back — it stays open until someone responds.',
  'alertCard.read': 'Somebody here has already opened it. Read is not the same as resolved.',
  'alertCard.unread': 'Nobody here has opened it yet.',

  // ── Session ──────────────────────────────────────────────────────────────
  'session.idleTitle': 'Session about to expire',
  'session.idleBody': 'You will be signed out in {seconds} seconds.',
  'session.stayIn': 'Stay signed in',
  'session.signOutNow': 'Sign out now',

  // ── Public site: landing page and Support Center ─────────────────────────
  // The only pages anyone can read without an account, which is why every word
  // of them is translated: someone who does not read English must be able to
  // find out what this system is and how to get help with it BEFORE they are
  // in a position to change the language inside it.
  //
  // Nothing here states a quantity the repository cannot substantiate. The four
  // figures on the landing page are counted from the code and the shipped
  // datasets (see lib/site.ts); there are no case totals and no uptime claims.

  // Header, footer and shared chrome
  'site.homeLink': 'Sentinel — front page',
  'site.navLabel': 'Site navigation',
  'site.skipToContent': 'Skip to content',
  'site.supportCenter': 'Support Center',
  'site.supportShort': 'Support',
  'site.login': 'Login',
  'site.backHome': 'Back to home',
  'site.footerBlurb': 'The national intelligence platform of the Republic of Rwanda, operated by the security and justice services and restricted to authorized personnel.',
  'site.footerNavLabel': 'Footer links',

  // Hero
  'site.heroTitle': 'From the village to the case file, one national picture',
  'site.heroLead': "Sentinel is the secure platform where Rwanda's security and justice services record what they know, warn each other early, and account for every action they take.",
  'site.heroCta': 'Access Sentinel',
  'site.heroScroll': 'What it does',

  // The four figures
  'site.factServices': 'Services connected',
  'site.factDistricts': 'Districts covered',
  'site.factStages': 'Steps from report to case',
  'site.factLanguages': 'Interface languages',

  // Overview
  'site.overviewEyebrow': 'What Sentinel is',
  'site.overviewTitle': 'A single, accountable record of what the state knows',
  'site.overviewLead': 'Information about a threat used to stay in whichever service happened to receive it. Sentinel is where it is written down once and shared with the services that need it, under rules that decide who may see what.',
  'site.over1Title': 'One register',
  'site.over1Body': 'People, cases, warrants, custody and movement are held in one national register rather than a copy per service, so two officers looking at the same person see the same record.',
  'site.over2Title': 'One chain of custody',
  'site.over2Body': 'Every record carries where it came from, who changed it and when. Corrections are proposed, reviewed and kept — nothing is quietly overwritten.',
  'site.over3Title': 'One set of rules',
  'site.over3Body': 'What an officer may open is decided by their role, their service and their clearance, and the decision is made by the system rather than by convention.',

  // Capabilities
  'site.capEyebrow': 'Key capabilities',
  'site.capTitle': 'What the platform does',
  'site.capLead': 'Six things the services do here every working day.',
  'site.cap1Title': 'National register',
  'site.cap1Body': 'One register of persons of interest, carrying the profile, the history and the current status that each service is permitted to see.',
  'site.cap2Title': 'Cases and investigations',
  'site.cap2Body': 'Case files with their team, their evidence, their warrants and their summonses, from the day they are opened to the day they are closed.',
  'site.cap3Title': 'Alerts and early warning',
  'site.cap3Body': 'A report that matters raises an alert and is routed to the service that has to act on it, instead of waiting to be noticed.',
  'site.cap4Title': 'Identity verification',
  'site.cap4Body': 'Check a person against the register by document, by number or by face — at a border post, at a checkpoint or at a desk.',
  'site.cap5Title': 'Intelligence network',
  'site.cap5Body': 'The links between people, places and events drawn as a graph, so a pattern becomes something you can see rather than something you must remember.',
  'site.cap6Title': 'Audit and accountability',
  'site.cap6Body': 'Every search, every view and every change is written to an audit log that cannot be edited from inside the application.',

  // How it works — the six stages reuse login.flow* for their names
  'site.flowEyebrow': 'How Sentinel works',
  'site.flowLead': 'Six steps, in the order they happen. Each one leaves a record the next one can use.',
  'site.flow1Body': 'A village leader or a patrol reports what they saw, in their own language, from wherever they are.',
  'site.flow2Body': 'The report becomes a record — dated, located, and attributed to whoever filed it.',
  'site.flow3Body': 'Records are matched against the register and against each other, and what connects them is made visible.',
  'site.flow4Body': 'Whatever crosses the threshold raises an alert and is routed to the service with the mandate to act.',
  'site.flow5Body': 'That service acts while there is still time to prevent something, and records what it did.',
  'site.flow6Body': 'What remains becomes a case file, with the trail that produced it already attached.',

  // Platform preview
  'site.previewEyebrow': 'Platform preview',
  'site.previewTitle': 'One system, {count} services',
  'site.previewLead': 'Each service works in its own space, on the shared register, within its own mandate. No service holds a copy of everything.',
  'site.previewWindowLabel': 'Illustration of the Sentinel interface, showing the navigation and the services that hold a workspace',
  'site.previewServices': 'Services with a workspace',
  'site.previewCaption': 'An illustration of the interface, not live data. Nothing on this page is drawn from the register.',

  // Security and trust
  'site.secEyebrow': 'Security and trust',
  'site.secTitle': 'Built to be answerable',
  'site.secLead': 'A system holding this kind of information has to be able to show what was done inside it, and by whom.',
  'site.sec1Title': 'Role and clearance',
  'site.sec1Body': 'Access is granted by role, by service and by clearance level. An officer reaches what the mandate allows and no more, and the check is made on every request.',
  'site.sec2Title': 'Immutable audit trail',
  'site.sec2Body': 'Searches, views, changes and exports are recorded with the account, the time and the reason. The log is written to, never edited.',
  'site.sec3Title': 'Encrypted and time-limited',
  'site.sec3Body': 'Traffic is encrypted in transit, and a session left idle signs itself out rather than staying open on an unattended screen.',
  'site.sec4Title': 'Institutional ownership',
  'site.sec4Body': 'Each service owns the records it creates and administers its own accounts. There are no shared logins and no anonymous accounts.',

  // Closing call to action
  'site.ctaTitle': 'Access is for authorized personnel',
  'site.ctaLead': 'Sign in with the badge number and password issued by your service. If you have no credentials yet, your institution administrator issues them — Sentinel accounts are never self-registered.',
  'site.ctaSupport': 'Get help',
  'site.ctaNote': 'Every sign-in attempt, successful or not, is recorded.',

  // ── Support Center ───────────────────────────────────────────────────────
  'site.supportEyebrow': 'Support Center',
  'site.supportTitle': 'Help with Sentinel',
  'site.supportLead': 'How to get into the system, and what to do when something does not work. Accounts are issued by your own institution, so most answers start there.',
  'site.help1Title': 'Signing in',
  'site.help1Body': 'Your badge number and password are issued together with your account. The badge number is not case sensitive; the password is.',
  'site.help2Title': 'Getting an account',
  'site.help2Body': 'Accounts are created by your institution administrator in the admin console. There is no public registration and no self-service sign-up.',
  'site.help3Title': 'Access and permissions',
  'site.help3Body': 'If a page or a record is closed to you, your role or your clearance does not cover it. Your administrator can review what your account is allowed to reach.',
  'site.help4Title': 'Reporting a fault',
  'site.help4Body': 'Report faults through your institution, with the time, the page and what you were doing. Because every action is logged, a precise time makes a fault far quicker to find.',

  'site.faqEyebrow': 'Questions',
  'site.faqTitle': 'Frequently asked questions',
  'site.faqLead': 'The questions that can be answered from outside the system.',
  'site.faq1Q': 'How do I get a Sentinel account?',
  'site.faq1A': 'Your institution administrator creates it. An account is tied to a service, a role and a clearance level, so it can only be issued by someone inside your own service. There is no public registration.',
  'site.faq2Q': 'I cannot sign in. What should I check first?',
  'site.faq2A': 'Check the badge number against your credentials and re-enter the password. If the screen says the server cannot be reached, the platform is starting or unavailable and your credentials were never checked — wait a moment and try again.',
  'site.faq3Q': 'I have forgotten my password.',
  'site.faq3A': 'Passwords are reset by your institution administrator, who will confirm who you are first. Nothing on the sign-in screen can reset a password.',
  'site.faq4Q': 'Why can another officer see a record that I cannot?',
  'site.faq4A': 'Records are restricted by service and by clearance, so two officers looking at the same person can legitimately see different amounts of it. If your access looks wrong for your duties, your administrator can review it.',
  'site.faq5Q': 'Is what I do inside Sentinel recorded?',
  'site.faq5A': 'Yes. Every search, view, change and export is written to an audit log with your account and the time. That is deliberate: it is what allows the register to be trusted and misuse to be found.',
  'site.faq6Q': 'Can I use Sentinel in Kinyarwanda or French?',
  'site.faq6A': 'Yes. Use the globe in the header to change language. The choice is remembered for your account, and it can be made before signing in as well as after.',
  'site.faq7Q': 'Something on a record is wrong. Can I correct it?',
  'site.faq7A': 'Corrections are proposed from the record itself and reviewed by an authorized officer before they take effect. The original value and the correction are both kept.',

  'site.contactEyebrow': 'Getting help',
  'site.contactTitle': 'Who to ask',
  'site.contactFirstTitle': 'Start with your institution',
  'site.contactFirstBody': 'Your own service administers your account, your role and your clearance. It can reset a password, review your access and raise a fault on your behalf.',
  'site.contactNone': 'No central helpdesk number or address is published for Sentinel. Contact details are held by each institution, and the ones that apply to your account are your own.',
  'site.escalationTitle': 'When it is not your service',
  'site.escalationBody': 'A fault in the platform itself is escalated by your administrator to the system administration team, who hold the health, security and audit consoles.',
  'site.supportCtaTitle': 'Ready to sign in?',
  'site.supportCtaLead': 'The sign-in screen is the only way into the system, and the only place your credentials are checked.',

  // The forced first-password screen. Reached only when the account still stands on
  // a password an administrator issued — which is spent the moment it signs you in.
  'setPassword.title': 'Choose your own password',
  'setPassword.subtitle': 'One more step before you can use the system.',
  'setPassword.why': 'You signed in with a password an administrator issued. It worked once, and it will not work again — it is written in an e-mail and whoever opened your account knows it. Replace it now and this account is yours alone.',
  'setPassword.warning': 'Do not close this page before you finish. The password that let you in has already been used, so leaving now means asking an administrator to reset your credentials.',
  'setPassword.currentPassword': 'The password you just signed in with',
  'setPassword.newPassword': 'Your new password',
  'setPassword.confirmPassword': 'Repeat your new password',
  'setPassword.rule': 'At least 8 characters, and not the temporary one you were sent.',
  'setPassword.submit': 'Set my password',
  'setPassword.working': 'Setting your password…',
  'setPassword.mismatch': 'The two new passwords do not match.',
  'setPassword.tooShort': 'Your new password must be at least 8 characters.',
  'setPassword.done': 'Your password is set. Taking you in…',
  'setPassword.signedInAs': 'Signed in as {name} · {badge}',
  'setPassword.signOut': 'Sign out instead',

  // ── Help assistant ───────────────────────────────────────────────────────
  // The in-app helper an operator opens when they have forgotten how to do
  // something. Chrome first…
  'help.open': 'Help assistant',
  'help.title': 'Help assistant',
  'help.subtitle': 'Ask how to use Sentinel',
  'help.placeholder': 'Ask how to do something…',
  'help.send': 'Send',
  'help.close': 'Close help',
  'help.greeting': 'Hello — ask me how to use the system: signing in, finding a page, registering a suspect. You can also ask for a chart — try “cases by month”. Type a question, or pick one below.',
  'help.suggestions': 'Try asking',
  'help.noMatch': 'I do not have an exact answer for that yet. Try one of the questions below, or ask your system administrator.',
  'help.thinking': 'Thinking…',
  'help.openPage': 'Go to that page',

  // Small talk, so the first thing anyone types gets a real answer.
  'help.chat.hello': 'Hello! I can help you use Sentinel — ask how to sign in, open a case, register a suspect or find a page. You can also ask me for a chart: “cases by month”, “cases by district”, “alerts by severity”.',
  'help.chat.thanks': 'You are welcome. Ask me anything else about using the system.',
  'help.chat.bye': 'Any time. The help button stays here whenever you need it.',
  'help.chat.capabilities': 'Three things: I explain how to use the system — signing in, forms, pages, alerts; I answer questions about how Sentinel works; and I draw charts from your own records — try “cases by month” or “alerts by severity”.',

  // Charts counted from the register.
  'help.chart.loading': 'Reading the register…',
  'help.chart.empty': 'There is nothing to chart for that — no records matched.',
  'help.chart.failed': 'I could not read that data just now. Try again, or open the page itself.',
  'help.chart.forbidden': 'Your role does not have permission to read those records, so I cannot chart them. Ask your administrator if you need that access.',
  'help.chart.casesByMonth': 'Cases per month — last 12 months',
  'help.chart.casesByDistrict': 'Cases by district',
  'help.chart.casesByCategory': 'Cases by category',
  'help.chart.casesByStatus': 'Cases by status',
  'help.chart.alertsBySeverity': 'Alerts by severity',
  'help.chart.suspectsByStatus': 'Suspects by status',
  'help.viaLocal': 'Answered by your local model',

  // …then the topics. Each answer is written to stand alone: the assistant
  // matches free text to a topic and shows its answer, so an answer that only
  // works next to another one is a broken answer.
  'help.topic.signIn.title': 'Signing in',
  'help.topic.signIn.answer': 'Go to the sign-in screen and enter your badge number (for example SYS-ADM-001) with your password. If the screen also asks for a verification code, type the 6-digit code from your authenticator app. “Authentication failed — invalid credentials” means one of those is wrong — check them in that order, and stop after a couple of tries: repeated failures lock the account.',
  'help.topic.firstLogin.title': 'First-time sign-in',
  'help.topic.firstLogin.answer': 'The first time you sign in, the system takes you to Set Password: the password you were issued is temporary and must be replaced before you are let in. Next comes the Agreement screen, where you accept the current policies. Both steps run automatically — nothing else is needed before your dashboard opens.',
  'help.topic.forgotPassword.title': 'Forgot password',
  'help.topic.forgotPassword.answer': 'On the sign-in screen choose “Forgot password?” and enter your badge. There is no reset link and no code, by design: the request goes to your administrator, who issues you a new password. Sign in with it and you are taken straight back to Set Password to choose your own.',
  'help.topic.mfa.title': 'Verification code (MFA)',
  'help.topic.mfa.answer': 'If your account has two-factor authentication, the sign-in screen asks for a 6-digit code after the password. Open your authenticator app and type the current code before it expires — codes rotate every 30 seconds. If codes are rejected, set your phone clock to automatic; a drifting clock is the usual cause.',
  'help.topic.navigation.title': 'Finding your way around',
  'help.topic.navigation.answer': 'The sidebar on the left lists what your institution can do — Dashboard, Cases, Suspects, Alerts and the pages specific to your service. The page you are on is highlighted. On a phone the sidebar opens from the menu icon at the top left. Your badge, clearance and institution stay in the header.',
  'help.topic.newCase.title': 'Opening a new case',
  'help.topic.newCase.answer': 'Open Cases in the sidebar and start a new case. Fill the case block first: title and category are required, then status, clearance level, lead institution, incident date and location. Suspects, exhibits and investigators are added in the sections below it, and “Create Case & Submit Investigation” files everything together.',
  'help.topic.addSuspect.title': 'Registering a suspect',
  'help.topic.addSuspect.answer': 'Every institution registers a person with the same civil profile form. Start with the identity section — full name and date of birth are required — then residence, family and socio-economic details as your clearance allows. Search the register first: if the person is already known, link to their existing profile instead of creating a second one.',
  'help.topic.personCheck.title': 'Checking an identity',
  'help.topic.personCheck.answer': 'Identity checks are on the Person check page in your sidebar (the scan icon). Enter a national ID, or scan one, to see whether the person matches the national register: match, no match, or needs review. “No match” is a result to verify, not proof of anything — recheck the name spelling and the ID digits before concluding.',
  'help.topic.alerts.title': 'Alerts and notifications',
  'help.topic.alerts.answer': 'The Alerts page — the bell in the header, or Alerts in the sidebar — lists what needs attention, newest first. Severity runs CRITICAL, HIGH, MEDIUM, LOW; red badges are critical. Open an alert to see the record behind it, and acknowledge or share it from there.',
  'help.topic.reports.title': 'Charts and reports',
  'help.topic.reports.answer': 'Charts live on your dashboard and, for administrators, on Admin → Analytics: sign-in activity, security incidents and page traffic over the last 7 or 30 days, plus an hour-by-day heatmap. Those windows are fixed. For a document about one case, open the case and use its Report page.',
  'help.topic.language.title': 'Language and theme',
  'help.topic.language.answer': 'The header carries the language control — English, Français, Kinyarwanda — and the theme toggle, beside the bell. Choose once and the preference is saved to your account, so it follows you to any device. The switcher is also on the sign-in screen, before you authenticate.',
  'help.topic.session.title': 'Staying signed in',
  'help.topic.session.answer': 'You are signed out after 5 minutes without activity — a warning appears first, and any click or keypress keeps the session alive. If it does expire, sign in again; the case form keeps its draft on your device.',
  'help.topic.support.title': 'Getting help from an administrator',
  'help.topic.support.answer': 'Ask your system administrator: they can reset passwords, unlock accounts and grant permissions from the Admin console under Team accounts. If a page is missing from your sidebar, it is usually a permission your role does not carry yet. Have your badge number ready when you ask.',
} as const

/** Every key in the system. `rw` and `fr` must supply all of them. */
export type TranslationKey = keyof typeof en
