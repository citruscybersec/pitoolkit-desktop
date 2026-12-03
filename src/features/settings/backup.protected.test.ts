// "Back up now" while the records are protected: the key file goes beside
// the backup before the copy is made, and is taken away again if the copy
// fails. Without a password nothing of this happens (backup.test.ts).

import { beforeEach, describe, expect, it, vi } from 'vitest';

const lock = vi.hoisted(() => ({
  writeBackupKeyFile: vi.fn(async (_path: string) => true),
  removeBackupKeyFile: vi.fn(async (_path: string) => {}),
}));
vi.mock('../../lib/lock', async (original) => ({ ...(await original<typeof import('../../lib/lock')>()), ...lock }));

const { getDb } = await import('../../lib/db');
const { registerPreviewFolder } = await import('../../lib/files');
const { BACKUP_FOLDER, setSetting } = await import('../../lib/settings');
const { createTestDb } = await import('../../test/db');
const { runBackup } = await import('./backup');

const at = new Date(2026, 10, 28, 10, 15, 0);
let counter = 0;

beforeEach(async () => {
  await createTestDb();
  lock.writeBackupKeyFile.mockClear();
  lock.removeBackupKeyFile.mockClear();
  const folder = `Z:\\Protected${(counter += 1)}`;
  registerPreviewFolder(folder);
  await setSetting(BACKUP_FOLDER, folder);
});

describe('runBackup while protected', () => {
  it('writes the key file beside the backup before the copy', async () => {
    const db = await getDb();
    const order: string[] = [];
    lock.writeBackupKeyFile.mockImplementationOnce(async () => (order.push('key file'), true));
    const execute = vi.spyOn(db, 'execute');
    execute.mockImplementationOnce(async () => (order.push('copy'), { rowsAffected: 0, lastInsertId: 0 }));
    const result = await runBackup(at);
    expect(order).toEqual(['key file', 'copy']);
    expect(lock.writeBackupKeyFile).toHaveBeenCalledWith(result.path);
    expect(lock.removeBackupKeyFile).not.toHaveBeenCalled();
  });

  it('takes the key file away again when the copy fails', async () => {
    const db = await getDb();
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(runBackup(at)).rejects.toThrow(/could not be written/);
    expect(lock.removeBackupKeyFile).toHaveBeenCalledTimes(1);
  });

  it('copies nothing when the key file cannot be written', async () => {
    const db = await getDb();
    const execute = vi.spyOn(db, 'execute');
    lock.writeBackupKeyFile.mockRejectedValueOnce(new Error('The disk is full.'));
    await expect(runBackup(at)).rejects.toThrow(/Nothing was copied. The disk is full./);
    expect(execute).not.toHaveBeenCalledWith('VACUUM INTO $1', expect.anything());
  });

  it('removes nothing when the records are not protected', async () => {
    const db = await getDb();
    lock.writeBackupKeyFile.mockResolvedValueOnce(false);
    vi.spyOn(db, 'execute').mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(runBackup(at)).rejects.toThrow();
    expect(lock.removeBackupKeyFile).not.toHaveBeenCalled();
  });
});
