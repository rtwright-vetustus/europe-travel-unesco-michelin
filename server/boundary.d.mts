export declare const PRIVATE_HEADERS: Readonly<Record<string, string>>
export declare const SERVER_ONLY_ENV_KEYS: readonly string[]
export declare const PUBLIC_DATA_ALLOWED_FILES: readonly string[]

export declare function isRestrictedPublicPath(relPath: string): boolean
export declare function findRestrictedPublicPaths(dir: string, baseDir?: string): Promise<string[]>
export declare function findExposedViteSecrets(env?: Record<string, string | undefined>): string[]
