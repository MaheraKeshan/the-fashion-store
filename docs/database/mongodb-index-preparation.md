# Issue #3 – Production MongoDB Index Preparation and Verification

**Project:** The Fashion Store – Development  
**Repository:** [MaheraKeshan/the-fashion-store](https://github.com/MaheraKeshan/the-fashion-store)  
**Issue:** #3 – Prepare and verify production MongoDB indexes before rollout  
**Area:** Database  
**Priority:** High  
**Task Type:** Task  
**Final Status:** Done  
**Target Database:** MongoDB Atlas – Cluster0 (`test`)

---

## 1. Objective

Prepare and verify the MongoDB indexes required by the application's Mongoose models before rollout.

The objective was to ensure that the database had the expected indexes, that critical unique constraints were correctly enforced, and that existing indexes were preserved.

The work also included fixing a compatibility issue in the index preparation script caused by the Mongoose 8 API behavior.

## 2. Development Lifecycle

### Stage 1 – Todo

**Initial status:** Todo

The issue was created to establish a reliable process for preparing and verifying production database indexes.

Initial scope:

- Run the index preparation script against the intended MongoDB database.
- Verify declared indexes against existing database indexes.
- Check unique constraints and identify potential duplicate-key conflicts.
- Preserve existing indexes.
- Confirm that the database was ready for the intended rollout.

### Stage 2 – In Progress

**Status:** In Progress

The index preparation script was executed against the intended MongoDB Atlas database.

#### Initial verification

A read-only inspection using MongoDB `listIndexes` and duplicate-key aggregation established that:

- All declared Mongoose indexes already existed.
- Critical unique indexes were present.
- No duplicate-key groups were found.
- TTL and collation indexes were present.
- Three legacy product indexes needed to be preserved.

#### Issue discovered

The initial execution of `npm run db:indexes` failed with:

`TypeError: Cannot read properties of undefined (reading 'length')`

**Root cause:** In Mongoose 8, `Model.createIndexes()` resolves without returning an array of indexes. The existing script incorrectly attempted to access the `length` property of its return value.

#### Implementation and fix

Updated:

`apps/api/scripts/prepare-database-indexes.ts`

Changes:

- Removed the incorrect assumption that `createIndexes()` returns an array.
- Correctly awaited the `createIndexes()` operation.
- Added model and collection logging.
- Added a processed-model count.
- Extracted reusable index preparation logic.
- Added a direct-execution guard to prevent database operations when the script is imported by tests.
- Preserved error handling and database disconnection.
- Maintained non-destructive index preparation behavior.

Added:

`apps/api/tests/prepare-database-indexes.test.ts`

Automated tests cover:

1. Importing all 12 models without triggering database connection side effects.
2. Correctly handling the void-returning `createIndexes()` operation and logging processed models.
3. Propagating index preparation errors.

Updated:

`apps/api/package.json`

Included the new test file in the backend test execution.

### Stage 3 – In Review

**Status:** In Review

After the implementation fix, the index preparation script was executed successfully against MongoDB Atlas.

#### Execution results

Command:

`npm run db:indexes`

Results:

- Exit code: 0
- MongoDB connection: Successful
- Mongoose models processed: 12
- Index preparation: Successful

All 12 models were processed:

1. AdminAuditEvent
2. AdminSession
3. AdminUser
4. Category
5. Collection
6. CustomerPasswordReset
7. CustomerSession
8. Customer
9. Order
10. ProductVariant
11. Product
12. StoreSettings

#### Post-execution verification

A second read-only verification was performed using MongoDB `listIndexes` and duplicate-key aggregation.

Results:

- All declared indexes matched the actual database indexes.
- All five critical unique indexes were verified.
- TTL indexes were verified.
- Collation index was verified.
- Zero duplicate-key groups were found.
- Zero missing indexes.
- Zero mismatched indexes.
- Zero existing indexes removed.
- All three legacy product indexes were preserved.
- No database documents were modified during verification.

#### Critical unique indexes verified

| Collection | Index | Unique |
|---|---|---|
| admin_users | email_1 | Yes |
| admin_sessions | tokenHash_1 | Yes |
| store_settings | storeKey_1 | Yes |
| orders | orderNumber_1 | Yes |
| orders | idempotencyKey_1 | Yes |

#### Legacy product indexes preserved

- `status_1_category_1_createdAt_-1`
- `status_1_price_1`
- `status_1_slug_1`

### Stage 4 – Done

**Final status:** Done

The implementation, database preparation, post-execution verification, and automated checks were completed successfully.

#### Automated validation

| Validation | Result |
|---|---|
| Backend TypeScript typecheck | Passed |
| Backend build | Passed |
| Backend automated tests | 48/48 passed |
| Index preparation script | Passed |
| MongoDB Atlas verification | Passed |

#### Final acceptance criteria

- [x] Run index preparation against the intended MongoDB database.
- [x] Verify declared indexes against actual database indexes.
- [x] Verify critical unique constraints.
- [x] Check for duplicate-key conflicts.
- [x] Verify TTL and collation indexes.
- [x] Preserve existing legacy indexes.
- [x] Fix Mongoose 8 compatibility issue.
- [x] Add automated tests for the index preparation script.
- [x] Pass backend typecheck, build, and automated tests.
- [x] Complete read-only post-execution verification.

**Completion result:** Production MongoDB index preparation and post-execution verification completed successfully.

No database documents were modified during the verification process.

---

## 3. Technical Files Changed

| File | Purpose |
|---|---|
| `apps/api/scripts/prepare-database-indexes.ts` | Fixed and improved index preparation |
| `apps/api/tests/prepare-database-indexes.test.ts` | Added automated tests |
| `apps/api/package.json` | Registered the new test file |

## 4. Technologies and Concepts Used

- MongoDB Atlas
- MongoDB indexes
- Mongoose 8
- TypeScript
- Node.js
- Automated testing
- Database integrity
- Unique constraints
- TTL indexes
- Collation
- Read-only database verification
- Git and GitHub issue tracking

## 5. Important Engineering Decisions

**Non-destructive index preparation**

The preparation process creates declared indexes without intentionally removing existing indexes.

**Read-only verification**

Database index inspection and duplicate-key aggregation were used to verify the result without modifying documents.

**Automated regression testing**

Tests were added to prevent the Mongoose 8 return-value compatibility issue from recurring.

**Separation of implementation and verification**

The task moved into In Review after implementation and verification evidence were available, before being accepted as Done.

## 6. Final Outcome

Issue #3 was completed successfully.

The index preparation script now works with Mongoose 8, all 12 application models were processed, and the intended MongoDB Atlas indexes were verified.

All 48 backend tests passed, along with the backend typecheck and build.

**GitHub Issue:** [View Issue #3](https://github.com/MaheraKeshan/the-fashion-store/issues/3)

**Final workflow:** Todo → In Progress → In Review → Done