export const account = {
	title: 'Backup and sync',
	settingsBack: 'Settings',
	hevy: {
		title: 'Import from Hevy',
		hint: 'Bring your past workouts here',
	},
	agents: {
		title: 'AI agents',
		hint: 'Connect Claude or ChatGPT',
		lastUsed: (when: string) => `AI agent, last used ${when}`,
		unused: 'AI agent, not used yet',
		end: 'Disconnect',
		endLabel: (agent: string) => `Disconnect ${agent}`,
		endTitle: (agent: string) => `Disconnect ${agent}?`,
		endText: (name: string) => `It stops seeing the workouts of ${name} at once.`,
		withPhone: (count: number) =>
			count === 1 ? 'Also disconnect their AI agent' : `Also disconnect their ${count} AI agents`,
	},
	restPush: {
		label: 'Alert outside the app',
		off: 'Off',
		on: 'On',
		hint: 'A notification when the rest ends, also with the phone locked. Needs signal.',
		turningOn: 'Turning on…',
		problems: {
			'signed-out': 'Sign in first, under Backup and sync.',
			unsupported: 'Add gymdrn to the Home Screen and turn this on there.',
			blocked: 'Notifications are blocked. Allow them for gymdrn in the phone’s settings.',
			failed: 'Couldn’t turn it on. Check the signal and try again.',
		},
	},
	shortStatus: {
		signedOut: 'Not signed in',
		ended: 'Signed out by the owner',
		backedUp: 'Backed up',
		syncing: 'Backing up…',
		offline: 'No signal',
		offlineWaiting: (count: number) =>
			count === 1 ? 'No signal, 1 change waiting' : `No signal, ${count} changes waiting`,
		failed: 'Couldn’t reach the server',
		waiting: (count: number) => (count === 1 ? '1 change waiting' : `${count} changes waiting`),
		refused: (count: number) =>
			count === 1 ? '1 item couldn’t be backed up' : `${count} items couldn’t be backed up`,
	},
	intro:
		'Everything is saved on this phone only. Sign in to back it up and use it on another phone. Codes come from the owner of this app.',
	signedOutIntro:
		'What was backed up is still there. Changes stay on this phone only until you sign in again.',
	iosNote:
		'Add gymdrn to the Home Screen and sign in there. The installed app keeps its own data, and a code works once.',
	endedNotice: 'This phone was signed out. Your workouts are still here.',
	codeLabel: 'Invite code',
	codeHint: '16 letters and numbers. Capitals, spaces and dashes don’t matter.',
	signIn: 'Sign in',
	signingIn: 'Signing in…',
	errors: {
		code: 'That code didn’t work. Check it and try again, or ask the owner for a new one.',
		tooMany: 'Too many tries. Wait 15 minutes and try again.',
		offline: 'No signal. Your code is still here. Try again when the signal is back.',
		otherAccount: 'This phone has another person’s workouts. Ask for a code for that person.',
		failed: 'Something went wrong on the server. Try again in a moment.',
	},
	syncStatus: {
		backedUp: 'Everything is backed up',
		syncing: 'Backing up…',
		offline: 'No signal. We’ll check again when the signal is back.',
		offlineNothing: 'No signal. Nothing on this phone is waiting to be backed up.',
		offlineWaiting: (count: number) =>
			count === 1
				? 'No signal. 1 change is saved on this phone and goes up when the signal is back.'
				: `No signal. ${count} changes are saved on this phone and go up when the signal is back.`,
		failed: 'Couldn’t reach the server. Trying again soon.',
		failedWaiting: (count: number) =>
			count === 1
				? 'Couldn’t reach the server. 1 change is saved on this phone. Trying again soon.'
				: `Couldn’t reach the server. ${count} changes are saved on this phone. Trying again soon.`,
		waiting: (count: number) =>
			count === 1
				? '1 change is saved on this phone and goes up soon.'
				: `${count} changes are saved on this phone and go up soon.`,
		underWay: 'Everything else is backed up. The workout under way goes up when you finish it.',
		refused: (count: number) =>
			count === 1
				? '1 item couldn’t be backed up. It is still on this phone.'
				: `${count} items couldn’t be backed up. They are still on this phone.`,
	},
	lastSynced: (when: string) => `Last backed up ${when}`,
	backUpNow: 'Back up now',
	peopleLink: 'People and phones',
	signOut: 'Sign out',
	signOutSheet: {
		title: 'Sign out of this phone?',
		text: 'Your workouts stay on this phone. New ones won’t be backed up, and signing in again needs a new code.',
		owner:
			'You make the codes. If you have no other phone signed in, you need your computer to get back in.',
		waiting: (count: number) =>
			count === 1 ? '1 change is not backed up yet.' : `${count} changes are not backed up yet.`,
		confirm: 'Sign out',
		cancel: 'Cancel',
	},
	peopleTitle: 'People and phones',
	you: 'You',
	thisPhone: 'This phone',
	lastSeen: (when: string) => `Last seen ${when}`,
	noPhones: 'No phones yet',
	codeUntil: (date: string) => `Unused code works until ${date}`,
	newCode: 'New code',
	replaceCode: 'Replace code',
	anotherPhone: 'Code for another phone',
	endSession: 'End session',
	endSessionLabel: (phone: string) => `End session on ${phone}`,
	notOwner: 'Only the owner of this app can manage people and phones.',
	loadFailed: 'Couldn’t load people and phones.',
	offline: 'No signal. Connect to the internet to manage people and phones.',
	retry: 'Try again',
	endSheet: {
		title: 'End this session?',
		phone: (name: string, phone: string, when: string) => `${name}, ${phone}, last seen ${when}`,
		text: 'This phone stops backing up. Its workouts stay on it.',
		confirm: 'End session',
		cancel: 'Cancel',
	},
	invite: 'Invite someone',
	inviteSheet: {
		title: 'Invite someone',
		nameLabel: 'Name',
		nameRequired: 'Enter a name to make a code.',
		makeCode: 'Make code',
		making: 'Making code…',
		cancel: 'Cancel',
	},
	codeSheet: {
		title: (name: string) => `Code for ${name}`,
		worksUntil: (date: string) => `Works once, until ${date}.`,
		shownOnce: 'It won’t be shown again.',
		share: 'Share',
		copy: 'Copy',
		copied: 'Copied',
		close: 'Close',
		copyFailed: 'Couldn’t copy. Select the code and copy it.',
	},
	actionErrors: {
		offline: 'No signal. Try again when the signal is back.',
		forbidden: 'Only the owner of this app can do this.',
		missing: 'This person is no longer here.',
		failed: 'Something went wrong. Try again.',
		invalid: 'Check what you typed and try again.',
	},
};
