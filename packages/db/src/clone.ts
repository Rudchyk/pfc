import { backup, restore, verifyBackup } from './backup.ts';
import { assertDatabaseAbsent, createLocalDatabase, withVerifiedDatabase } from './operations.ts';
import { branchDatabaseName, resolveLocalTarget } from './target.ts';
import { runCloneFlow } from './workflows.ts';

export async function cloneBranchDatabase(branch: string | undefined, env: NodeJS.ProcessEnv) {
  const target = resolveLocalTarget(branchDatabaseName(branch), env);
  const source = resolveLocalTarget('pfc', env);

  const archive = await runCloneFlow({
    preflight: async () => {
      await withVerifiedDatabase(source, async () => {});
      await assertDatabaseAbsent(target);
    },
    backupAndVerify: async () => {
      const file = await backup(source, env.DATABASE_BACKUP_DIR);
      await verifyBackup(file);
      console.log('Verified source backup: ' + file);
      return file;
    },
    create: () => createLocalDatabase(target),
    restore: (file) =>
      withVerifiedDatabase(target, (database) => restore(database, target, file)),
  });

  return { name: target.name, archive };
}
