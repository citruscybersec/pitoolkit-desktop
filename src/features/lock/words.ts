// Every line the password screens say, in one place, so the wording can be
// read and judged without opening the app. The word is "password" and
// "protected"; "encryption" appears once, behind More, for people who look
// for it.

export const WORDS = {
  what: {
    line: 'It protects your records on this PC and the backups made while it is on, not the files in case folders.',
    more:
      'Protected: the records PIToolkit keeps on this PC, and the backups made while the password is on. Not protected: backups made before you set it, the files in case folders, the Word documents PIToolkit makes and the spreadsheets it exports. It does not help while PIToolkit is open and someone else uses the PC. This is also called encryption.',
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
    restoreWaiting: 'A protected backup is waiting to be restored. Type the password it was made with.',
    restoreWaitingNew:
      'A protected backup is waiting to be restored. Type the new password you chose when you opened it with its recovery key.',
    cancelRestoreLine: 'Chose the wrong backup, or do not know its password?',
    cancelRestore: 'Cancel the restore',
    cancellingRestore: 'Cancelling…',
  },
  missing: {
    title: 'PIToolkit cannot find your records',
    line: 'Your protected records are not where PIToolkit keeps them, so nothing has been opened.',
    check:
      'An antivirus or other security program may have moved the file. Check it, put the file back, then choose Try again.',
    checkMore:
      'The records file is pitoolkit.db, in PIToolkit’s own folder on this PC. Your password and its key file are kept as they are, so the password opens the records again once the file is back.',
    tryAgain: 'Try again',
    trying: 'Restarting…',
    notRestarted: 'PIToolkit did not restart. Close it and open it again.',
    restoreLine: 'Or restore a backup made while your password was on.',
    restoreMore:
      'A backup made before you set the password, or with another password, is not restored here: your password would then not open your records if they come back. If they are gone for good, choose Start again, then restore it from Settings.',
    copyLine:
      'PIToolkit still has a copy of your records, made while the password was being changed. If the file does not come back, Start again keeps that copy for you to restore from Settings.',
    goneLine: 'Records gone for good, and no backup?',
    restoreCancelled: 'The restore was cancelled. Your password and its key file are kept as they are.',
  },
  /** A protected backup chosen on a PC with no records file, and no password before it, that did not go in at the restart. */
  restoreNotPut: {
    title: 'The backup was not restored',
    line: 'The protected backup you chose could not be put in place, so nothing has been opened.',
    stillWaiting: 'It is still waiting. Try again makes another attempt; or cancel it: PIToolkit then opens without a password, as before you chose it.',
  },
  damagedRecords: {
    title: 'Your records file is damaged',
    line: 'Your password is right, but PIToolkit cannot read your records file, so it has not opened or changed it.',
    lineAfterRestore: 'Your password is right, but PIToolkit cannot read your records file, so it has not opened it.',
    restoreLine: 'Restore a backup to carry on. Your password stays as it is.',
    restoreMore:
      'PIToolkit keeps the damaged file under a new name beside the restored records, and never deletes it. If no backup will do, save a support file for whoever helps you with PIToolkit.',
    restoreFailed: 'The backup you chose was not restored.',
    restoreFailedMore: 'More about what happened',
    stillWaiting: 'It is still waiting. Try again makes another attempt; or cancel it and choose another backup.',
    cancelRestore: 'Cancel the restore',
    cancellingRestore: 'Cancelling…',
  },
  recover: {
    title: 'Use your recovery key',
    line: 'Type the 16 groups from your recovery sheet, then choose a new password.',
    missing: 'Your password cannot be checked on this PC, because PIToolkit’s key file is missing. Use your recovery key to open your records instead.',
    damaged: 'Your password cannot be checked on this PC, because PIToolkit’s key file is damaged. Use your recovery key to open your records instead.',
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
    notForTheseOrDamaged:
      'That recovery key did not open your records. Either it is for other records, or your records file is damaged.',
    cannotTellLine: 'With the key file damaged or gone, PIToolkit cannot tell which.',
    cannotTellNewerLine: 'With the key file made by a newer version of PIToolkit, this version cannot read it, so it cannot tell which.',
    cannotTellMore:
      'If the sheet is the one for this PC, the records file is damaged: save a support file for whoever helps you with PIToolkit. A backup can be restored after starting again.',
    lostBoth: 'Lost the recovery key too?',
    newer: 'Your password was set up by a newer version of PIToolkit. Use your recovery key to open your records here instead.',
    useKey: 'Use your recovery key',
    startAgain: 'Start again with no records…',
    lostBothMore:
      'Then nobody can open these records. A backup made before you set a password can still be restored on another PC, or after PIToolkit is installed again.',
  },
  startAgain: {
    title: 'Start again with no records?',
    kept: 'Your locked records are not deleted. They are set aside on this PC: if the recovery sheet turns up, restore them from Settings.',
    keptOwn:
      'Your own records, which are not protected, are not deleted. They are set aside on this PC, and the backup waiting to be restored is not restored. You can restore your records from Settings.',
    keptMissing:
      'Your records file is not here, so only its key file is set aside. If the file turns up, your recovery key opens it.',
    keptMissingCopy:
      'Your records file is not here, so its key file is set aside, with the copy of your records PIToolkit made while the password was being changed. If the file turns up, your recovery key opens it.',
    restart: 'PIToolkit restarts with no records and no password.',
    backup: 'A backup made before you set the password can be restored afterwards from Settings.',
    confirm: 'Set the locked records aside and start again',
    notRestarted: {
      locked: 'Your locked records were set aside. Close PIToolkit and open it again to start with no records.',
      'restore-waiting': 'Your own records were set aside. Close PIToolkit and open it again to start with no records.',
      missing: 'The key file was set aside. Close PIToolkit and open it again to start with no records.',
      'missing-copy':
        'The key file and the copy of your records were set aside. Close PIToolkit and open it again to start with no records.',
    },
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

  damaged: {
    otherWays: 'More ways to open them',
    otherWaysLine: 'If these records were protected by a password, your recovery key may open them.',
    link: 'Use a recovery key',
    title: 'Use your recovery key',
    line: 'If these records were protected by a password and its key file has gone, your recovery key opens them.',
    notForThese: 'That recovery key does not open these records.',
    back: 'Back',
  },

  backup: {
    title: 'This backup is protected',
    line: 'Type the password it was made with.',
    label: 'The backup’s password',
    wrong: 'That password does not open this backup.',
    useKey: 'Use its recovery key instead',
    usePassword: 'Use its password instead',
    keyLine: 'Type the 16 groups from the backup’s recovery sheet.',
    unreadableTitle: 'This file cannot be read as it is',
    keyFileMissing: 'It is not a PIToolkit backup that can be read as it is. If it was made with a password, its recovery key opens it.',
    keyFileDamaged: 'Its key file is damaged, so its recovery key is needed.',
    keyFileNewer: 'Its key file was made by a newer version of PIToolkit, so its recovery key is needed.',
    keyFileMore:
      'A backup made while the password was on has a small key file beside it, with the same name ending in .key. With it, the password opens the backup. Without it, only the recovery key does.',
    notForThis: 'That recovery key does not open this backup.',
    newLabel: 'Choose a password for PIToolkit',
    againLabel: 'Type it again',
    newHint: 'PIToolkit will ask for it each time it opens. At least 10 characters.',
    check: 'Check the backup',
    checking: 'Checking…',
    cancel: 'Cancel',
    becomesProtected: 'PIToolkit will then be protected by this backup’s password, and ask for it each time it opens.',
    becomesProtectedNew: 'PIToolkit will then be protected by the password you chose, and ask for it each time it opens.',
    keepsYours: 'Your own password stays as it is: the backup is protected with it as it is restored.',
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
    setAsideLine: 'They are listed in Settings › Storage, under Kept before a restore.',
    setAsideOwnTitle: 'Your records were set aside',
    setAsideOwnLine: 'They were not protected. They are listed in Settings › Storage, under Kept before a restore.',
    setAsideMissingTitle: 'PIToolkit started again with no records',
    setAsideMissingLine:
      'Your records file was not here, so only its key file was set aside. If the file turns up, your recovery key opens it.',
    setAsideCopyLine:
      'Your records file was not here, so its key file was set aside, with the copy of your records PIToolkit made while the password was being changed. That copy is listed in Settings › Storage, under Kept before a restore.',
    setAsideCopyWaitingLine:
      'Your records file was not here, so its key file was set aside. The copy of your records PIToolkit made while the password was being changed is beside it, but could not be given its set-aside name, so it is not listed in Settings.',
    setAsideCopyWaitingMore:
      'It is in PIToolkit’s own folder on this PC, beside the key file that was set aside, with a name ending in .waiting. PIToolkit never deletes it.',
    onUndoneTitle: 'Your records were not protected',
    onUndoneLine: 'The password could not be set, so your records are as they were, without a password. You can set it again in Settings.',
    restoreUndoneTitle: 'The backup was not restored',
    restoreUndoneLine: 'The restore could not be finished, so your records are as they were. You can restore the backup again from Settings.',
    offUndoneTitle: 'The password was not turned off',
    offUndoneLine: 'The change could not be finished, so your records are still protected by your password. You can turn it off again in Settings.',
  },
  deleteCopy: {
    title: 'Delete the unprotected copy?',
    body: 'This deletes the unprotected copy kept when you set the password:',
    others: 'Your protected records and the other kept files are not touched.',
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
    othersLine: 'Some kept copies of your records on this PC are not protected.',
    othersMore:
      'They are copies kept by a restore, or records set aside to start again, from before the password or while it was off. PIToolkit never deletes them. Delete them in File Explorer once you are sure you no longer need them.',
    openFolder: 'Open folder',
    backupLine: 'Backups made while the password is on are protected by it too. Earlier backups are not.',
    backupMore:
      'A small key file is saved beside each protected backup. With it, your password opens the backup on another PC. Without it, your recovery key does. Backups made before you set the password are not protected: delete them, or keep them somewhere safe.',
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
