// Every line the password screens say, in one place, so the wording can be
// read and judged without opening the app. The word is "password" and
// "protected"; "encryption" appears once, behind More, for people who look
// for it.

export const WORDS = {
  what: {
    line: 'It protects your records and backups on this PC, not the files in case folders.',
    more:
      'Protected: the records PIToolkit keeps on this PC, and its backups. Not protected: the files in case folders, the Word documents PIToolkit makes and the spreadsheets it exports. It does not help while PIToolkit is open and someone else uses the PC. This is also called encryption.',
  },
  lostBoth:
    'If you lose both the password and the recovery key, nobody can open your records, not even the people who make PIToolkit.',

  unlock: {
    title: 'Enter your password',
    label: 'Password',
    open: 'Open',
    checking: 'Checking…',
    wrong: 'That password did not open your records.',
    forgot: 'Forgot your password?',
  },
  recover: {
    title: 'Use your recovery key',
    line: 'Type the 16 groups from your recovery sheet, then choose a new password.',
    missing: 'Your password cannot be checked on this PC, because PIToolkit’s key file is missing. Your recovery key still opens your records.',
    damaged: 'Your password cannot be checked on this PC, because PIToolkit’s key file is damaged. Your recovery key still opens your records.',
    keyFileMore:
      'The key file is kept beside your records. A clean-up or antivirus program may have removed or changed it. Opening with the recovery key makes a new one.',
    keyLabel: 'Recovery key',
    keyHint: 'Spaces, dashes and small letters are fine.',
    newLabel: 'New password',
    againLabel: 'Type the new password again',
    open: 'Open with the new password',
    back: 'Back to the password',
    notAKey: 'That is not a recovery key. It has 16 groups of 4 letters and numbers.',
    notForThese: 'That recovery key is for other records. Check that the sheet is the one for this PC.',
    lostBoth: 'Lost the recovery key too?',
    startAgain: 'Start again with no records…',
    lostBothMore:
      'Then nobody can open these records. A backup made before you set a password can still be restored on another PC, or after PIToolkit is installed again.',
  },
  startAgain: {
    title: 'Start again with no records?',
    kept: 'Your locked records are not deleted. They are set aside on this PC, in case the recovery sheet turns up.',
    restart: 'PIToolkit restarts with no records and no password.',
    backup: 'A backup made before you set the password can be restored afterwards from Settings.',
    confirm: 'Set the locked records aside and start again',
    failed: 'Nothing was changed.',
    notRestarted: 'Your locked records were set aside. Close PIToolkit and open it again to start with no records.',
  },
  newer: {
    title: 'This version of PIToolkit is too old for your password',
    line: 'Your password was set up by a newer version of PIToolkit, so this version cannot check it. Nothing has been changed.',
    next: 'Install the latest version of PIToolkit, then open it again. Your records will be there.',
  },
  password: {
    tooShort: 'Use at least 10 characters.',
    notSame: 'The two passwords are not the same.',
    hint: 'At least 10 characters.',
  },

  protect: {
    title: 'Set a password',
    line: 'PIToolkit will ask for this password each time it opens.',
    backUpLine: 'Make a backup first, in case anything goes wrong.',
    backUp: 'Back up now',
    backingUp: 'Backing up…',
    backedUp: 'Backup saved.',
    backedUpPreview: 'Preview mode cannot write a real backup; in the installed app it is saved now.',
    choose: 'Choose a password',
    newLabel: 'Password',
    againLabel: 'Type it again',
    next: 'Next',
    making: 'Making your recovery key…',
    keyTitle: 'Your recovery key',
    keyLine: 'This is the only way back in if you forget your password. Print it and keep it away from this PC.',
    checkTitle: 'Check the recovery key',
    checkLine: 'Type the last two groups from your sheet.',
    checkLabel: 'Last two groups',
    checkHint: 'For example 1A2B 3C4D.',
    notMatching: 'Those are not the last two groups. Look at the key again.',
    finish: 'Protect my records and restart',
    finishing: 'Protecting your records…',
    failed: 'Your records could not be protected. Nothing was changed: they are as they were.',
    restarting: 'Restarting…',
    notRestartedTitle: 'PIToolkit did not restart',
    notRestarted:
      'Your records will be protected the next time PIToolkit opens. Close PIToolkit and open it again now.',
    cancel: 'Cancel',
    back: 'Back',
  },
  key: {
    noPrinter: 'No printer? Write the 16 groups down by hand.',
    noPrinterMore:
      'Keep the sheet somewhere safe away from this PC, such as with your business papers. A copy saved on this PC protects nothing: whoever has the PC would have the key too. PIToolkit can show the key again from Settings while you still know your password.',
  },
  sheet: {
    title: 'PIToolkit recovery key',
    line1: 'This key opens your PIToolkit records if you forget your password. Type it in at "Forgot your password?".',
    line2: 'Keep it somewhere safe, away from your computer. Anyone with this key and your records can open them.',
  },

  after: {
    onTitle: 'Your records are now protected',
    onLine: 'PIToolkit will ask for your password each time it opens.',
    copyLine: 'PIToolkit kept an unprotected copy of your records from before, in case something went wrong.',
    copyMore:
      'Deleting it does not always wipe it from the disk. Keep Windows’ own drive protection (BitLocker) on if your PC has it.',
    deleteNow: 'Delete it now',
    keep: 'Keep it for now',
    deleted: 'The unprotected copy was deleted.',
    continue: 'Continue',
    offTitle: 'Your records are no longer protected',
    offLine: 'PIToolkit no longer asks for a password.',
    offMore: 'Backups made while the password was on still need it, or the recovery key, to be restored.',
    setAsideTitle: 'Your locked records were set aside',
    setAsideLine: 'They are listed under Kept before a restore in Settings.',
  },
  deleteCopy: {
    title: 'Delete the unprotected copy?',
    body: 'The unprotected copies of your records kept on this PC are deleted: the one from before you set a password, and any kept by an earlier restore. Your protected records are not touched.',
    confirm: 'Delete the copy',
    notYet: 'The copy can be deleted once your protected records have opened. Try again from Settings.',
  },

  settings: {
    heading: 'Password',
    offLine: 'Protect your records with a password that PIToolkit asks for each time it opens.',
    set: 'Set a password…',
    on: 'Protected',
    keyId: 'Recovery key ID',
    change: 'Change password…',
    show: 'Show the recovery key again…',
    stop: 'Stop protecting…',
    copyLine: 'An unprotected copy of your records from before is still on this PC.',
    deleteCopy: 'Delete it…',
    backupLine: 'Backups are protected by your password too.',
    backupMore:
      'A small key file is saved beside each backup. With it, your password opens the backup on another PC. Without it, your recovery key does.',
  },
  change: {
    title: 'Change password',
    current: 'Current password',
    newLabel: 'New password',
    againLabel: 'Type the new password again',
    confirm: 'Change password',
    busy: 'Changing…',
    wrong: 'That is not your current password.',
    done: 'Your password was changed. Your recovery key stays the same.',
  },
  show: {
    title: 'Show the recovery key',
    line: 'Type your password to see the recovery key again.',
    confirm: 'Show the key',
    busy: 'Checking…',
    wrong: 'That password is not right.',
    close: 'Close',
  },
  stop: {
    title: 'Stop protecting your records?',
    line: 'Your records will no longer be protected: anyone using this PC can open them. PIToolkit restarts to make the change.',
    more: 'Backups made while the password was on stay protected and still need it, or the recovery key, to be restored.',
    label: 'Password',
    confirm: 'Stop protecting and restart',
    busy: 'Making the change…',
    wrong: 'That password is not right.',
    notRestarted: 'Your records will no longer be protected from the next time PIToolkit opens. Close PIToolkit and open it again now.',
  },

  guide: {
    heading: 'A password for your records',
    line: 'PIToolkit can ask for a password each time it opens.',
    set: 'Set a password…',
    notNow: 'Not now',
    later: 'You can set one later in Settings.',
  },
} as const;
