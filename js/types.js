/**
 * Static index shapes written by scripts/scan-repos.py and read by the browser.
 * This module has no runtime exports. The typedefs are for JSDoc.
 */

/**
 * @typedef {Object} IndexFile
 * @property {1} schema
 * @property {string} generated
 * @property {string} reposPath
 * @property {true} readOnly
 * @property {number} totalBytes Sum of blob sizes of each repo's default branch. Not the zip size.
 * @property {string|null} exportZip
 * @property {Record<string, number>} contributions Author-local calendar day (YYYY-MM-DD) to commit count.
 * @property {RepoSummary[]} repos
 */

/**
 * @typedef {Object} RepoSummary
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} language
 * @property {string} updated UTC timestamp of the newest commit, or "" when the repo has none.
 * @property {string} defaultBranch
 * @property {string[]} branches
 * @property {number} commitCount
 * @property {number} bytes
 * @property {boolean} empty
 * @property {string} [error]
 */

/**
 * @typedef {Object} CommitMeta
 * @property {string} hash
 * @property {string} short
 * @property {string} author
 * @property {string} email
 * @property {string} date
 * @property {string} subject
 * @property {string} body
 */

/**
 * @typedef {"file"|"symlink"|"submodule"} EntryKind
 */

/**
 * @typedef {Object} TreeEntry
 * @property {string} path
 * @property {string} mode
 * @property {EntryKind} kind
 * @property {boolean} binary
 * @property {boolean} tooLarge
 * @property {number} size
 * @property {string} blob
 * @property {boolean} download
 * @property {string|null} raw
 * @property {string|null} media Content-addressed image URL for this tip blob, or null.
 * @property {boolean} image
 * @property {string|null} history
 * @property {string} commit
 * @property {string} commitFull
 * @property {string} subject
 * @property {string} author
 * @property {string} date
 */

/**
 * @typedef {Object} BranchFile
 * @property {1} schema
 * @property {string} id
 * @property {string} name
 * @property {string} branch
 * @property {string} tip
 * @property {string} short
 * @property {string} updated
 * @property {number} bytes
 * @property {string|null} zip
 * @property {boolean} truncatedCommits
 * @property {CommitMeta[]} commits
 * @property {string|null} readmePath
 * @property {string|null} readmeContent
 * @property {Record<string, string>} media Repo path to a content-addressed image URL.
 * @property {boolean} truncatedEntries
 * @property {TreeEntry[]} entries
 */

/**
 * @typedef {"ok"|"binary"|"too-large"|"missing"|"not-indexed"|"symlink"|"submodule"|"deleted"} ContentReason
 */

/**
 * @typedef {Object} FileRevision
 * @property {string} hash
 * @property {string} short
 * @property {string} author
 * @property {string} date
 * @property {string} subject
 * @property {string|null} content
 * @property {string|null} media
 * @property {boolean} image
 * @property {ContentReason} reason
 */

/**
 * @typedef {"ok"|"added"|"binary"|"too-large"|"missing"|"not-indexed"|"truncated"} BaselineReason
 */

/**
 * @typedef {Object} FileDoc
 * @property {1} schema
 * @property {string} path
 * @property {EntryKind} kind
 * @property {boolean} binary
 * @property {boolean} tooLarge
 * @property {number} size
 * @property {FileRevision[]} history
 * @property {string|null} baseline Text of the file before the oldest indexed revision.
 * @property {BaselineReason} baselineReason
 * @property {string|null} baselineMedia
 * @property {boolean} baselineImage
 */

/**
 * @typedef {Object} DayCommit
 * @property {string} hash
 * @property {string} short
 * @property {string} date
 * @property {string} subject
 * @property {number} files
 */

/**
 * @typedef {Object} DayRepo
 * @property {string} id
 * @property {string} name
 * @property {DayCommit[]} commits
 */

/**
 * @typedef {Object} DaysFile
 * @property {1} schema
 * @property {Record<string, DayRepo[]>} days
 */

/**
 * @typedef {Object} RevFile
 * @property {string} path
 * @property {string} oldPath
 * @property {string} status
 * @property {boolean} image
 * @property {boolean} binary
 * @property {number} size
 * @property {string|null} content
 * @property {string} reason
 * @property {string|null} media
 * @property {string|null} baseline
 * @property {string} baselineReason
 * @property {string|null} baselineMedia
 * @property {boolean} baselineImage
 */

/**
 * @typedef {Object} RevisionDoc
 * @property {1} schema
 * @property {string} hash
 * @property {string} short
 * @property {string} author
 * @property {string} email
 * @property {string} date
 * @property {string} subject
 * @property {string} body
 * @property {RevFile[]} files
 */

export {};
