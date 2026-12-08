## Backup and Restore Verification Report — 8 December 2026

### 1. Backup configuration

- **Database:** Atlas `Cluster0` / `test`
- **MongoDB version:** Atlas 8.0.40
- **Backup method:** `mongodump --archive`
- **Encryption:** age encryption
- **Backup file:** `fashion-store-test-20261208-125023.archive.age`
- **Backup size:** 31,229 bytes
- **Backup directory:** `C:\Users\User\SecureBackups\TheFashionStore`
- **Credentials:** Dedicated read-only MongoDB backup user, with credentials stored in a restricted local file.
- **Plaintext archive:** Not written to disk during the successful backup operation.

### 2. Recovery-key protection

- Private key stored in a restricted local directory.
- Separate recovery copy stored on USB drive `F:`.
- Recovery archive: `TheFashionStore-Recovery-Key.7z`
- Encryption: 7-Zip AES-256 with encrypted filenames.
- Archive integrity and password verification: **Passed**.

### 3. Restore drill

Restored the encrypted archive into a separate local MongoDB database named `restore_drill`.

| Verification | Result |
|---|---:|
| Collections restored | 12 |
| Documents restored | 49 |
| Documents failed | 0 |
| Orders restored | 3 |
| Orders indexes | 6 |
| Products indexes | 8 |
| Archive decryption | Passed |
| Actual restore | Passed |
| Post-restore count verification | Passed |

The restored database was verified independently. The Atlas source database was not modified.

### 4. Backup cleanup

- Removed the invalid archive from the earlier failed backup attempt.
- Retained the verified encrypted backup.
- Retained the restricted MongoDB credentials file.

### 5. Backup limitations and decisions

- **Atlas plan:** M0 Free; no upgrade planned at this stage.
- Managed Atlas backups and point-in-time recovery are unavailable under the current plan.
- Manual encrypted backups are not automated.
- The verified backup and recovery key are currently on separate storage devices, but the database backup still needs a separate off-site copy.
- Backup frequency, RPO and RTO remain to be formally defined and approved.

### 6. Order retention and privacy

- Proposed policy: indefinite order retention, subject to business/legal approval.
- No automatic order expiry or TTL deletion should be implemented until the retention policy is approved.
- Guest-order access, deletion and privacy handling still require a documented process.
- Before restoring a backup into production, previously approved customer deletion/anonymization requests must be reapplied. Older backups may contain personal data that was subsequently anonymized.

### 7. Overall result

**Technical backup and restore verification: PASSED.**

**Issue #6: Not yet fully complete.**

Business/legal retention approval, backup scheduling, off-site backup storage, RPO/RTO decisions and restore privacy procedures remain outstanding.