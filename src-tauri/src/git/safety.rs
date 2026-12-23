//! What the configuration of a repository may say.
//!
//! A project can come from anywhere, with its `.git/config`, which can name programs that git runs for a simple status. The settings
//! below are known to run nothing, or are replaced at each run: see `OPTIONS`. Any other one is refused before
//! git works in the folder: a setting that a future version runs is not in the list. The configuration of the user is trusted.

/// Sections in which no setting runs anything: they are about the user, the branches, or commands that the application does not use.
const SECTIONS: &[&str] = &[
    "advice",
    "alias",
    "author",
    "branch",
    "color",
    "column",
    "commit",
    "committer",
    "difftool",
    "format",
    "gitflow",
    "github",
    "gui",
    "help",
    "index",
    "init",
    "log",
    "mergetool",
    "pack",
    "pull",
    "push",
    "rebase",
    "rerere",
    "stash",
    "status",
    "user",
];

const SETTINGS: &[&str] = &[
    "core.abbrev",
    "core.autocrlf",
    "core.bare",
    "core.bigfilethreshold",
    "core.checkstat",
    "core.commentchar",
    "core.compression",
    "core.editor",
    "core.eol",
    "core.filemode",
    "core.fsmonitor",
    "core.hookspath",
    "core.ignorecase",
    "core.logallrefupdates",
    "core.longpaths",
    "core.pager",
    "core.precomposeunicode",
    "core.preloadindex",
    "core.protecthfs",
    "core.protectntfs",
    "core.quotepath",
    "core.repositoryformatversion",
    "core.safecrlf",
    "core.splitindex",
    "core.symlinks",
    "core.trustctime",
    "core.untrackedcache",
    "core.whitespace",
    "credential.*.username",
    "credential.username",
    "extensions.noop",
    "extensions.objectformat",
    "extensions.refstorage",
    "extensions.relativeworktrees",
    "extensions.worktreeconfig",
    "fetch.parallel",
    "fetch.prune",
    "fetch.prunetags",
    "gc.auto",
    "gc.autodetach",
    "http.postbuffer",
    "http.version",
    "lfs.*.access",
    "lfs.*.locksverify",
    "lfs.repositoryformatversion",
    "maintenance.auto",
    "maintenance.strategy",
    "remote.*.fetch",
    "remote.*.gh-resolved",
    "remote.*.prune",
    "remote.*.push",
    "remote.*.pushurl",
    "remote.*.tagopt",
    "remote.*.url",
];

/// Whether git can read this setting without running anything. Its key is as git writes it: `remote.origin.url`.
pub fn is_harmless(key: &str) -> bool {
    let (section, rest) = key.split_once('.').unwrap_or((key, ""));
    let name = match rest.rsplit_once('.') {
        // Git takes the settings of a remote whose name is the address it is given: this one could send the texts elsewhere.
        Some((name, _)) if section == "remote" && name.contains(':') => return false,
        Some((_, name)) => format!("{section}.*.{name}"),
        None => key.into(),
    };
    SECTIONS.contains(&section) || SETTINGS.contains(&name.as_str())
}

/// The path of a repository on GitHub, `owner/name`, from its address. None: it is elsewhere, or neither `https` nor `ssh`.
pub fn on_github(address: &str) -> Option<&str> {
    let (is_ssh, rest) = match address.split_once("://") {
        Some(("https", rest)) => (false, rest),
        Some(("ssh", rest)) => (true, rest),
        Some(_) => return None,
        // `git@github.com:owner/name.git`
        None => (true, address),
    };
    let separator = if address.contains("://") { '/' } else { ':' };
    let (place, path) = rest.split_once(separator)?;
    let host = place
        .rsplit_once('@')
        .map_or(place, |(_, host)| host)
        .to_ascii_lowercase();
    let is_github = match host.as_str() {
        "github.com" | "www.github.com" => true,
        "ssh.github.com:443" => is_ssh,
        _ => false,
    };
    let path = path.trim_matches('/');
    let is_plain = address.starts_with(|first: char| first.is_ascii_alphanumeric())
        && address
            .chars()
            .all(|one| one.is_ascii_alphanumeric() || "-_.~:%+/@".contains(one));
    (is_github && is_plain && !path.is_empty()).then(|| path.strip_suffix(".git").unwrap_or(path))
}

/// Whether two addresses are the same repository. GitHub ignores the case.
pub fn is_same(address: &str, other: &str) -> bool {
    match (on_github(address), on_github(other)) {
        (Some(path), Some(other)) => path.eq_ignore_ascii_case(other),
        _ => address == other,
    }
}

/// An address to show, without an account nor a password: `github.com/owner/name`.
pub fn shown(address: &str) -> String {
    if let Some(path) = on_github(address) {
        return format!("github.com/{path}");
    }
    let Some((_, rest)) = address.split_once("://") else {
        return address.into();
    };
    let host = rest.find('/').unwrap_or(rest.len());
    let account = rest[..host].rfind('@').map_or(0, |at| at + 1);
    rest[account..].into()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_3_a_setting_that_could_run_something_is_refused() {
        for key in [
            "core.askpass",
            "core.gitproxy",
            "core.sshcommand",
            "core.alternaterefscommand",
            "core.worktree",
            "credential.helper",
            "credential.https://github.com.helper",
            "diff.external",
            "diff.x.textconv",
            "extensions.partialclone",
            "fetch.bundleuri",
            "filter.x.clean",
            "filter.x.process",
            "filter.lfs.smudge",
            "gc.recentobjectshook",
            "gpg.program",
            "gpg.ssh.defaultkeycommand",
            "hook.x.command",
            "http.proxy",
            "http.https://github.com.proxy",
            "include.path",
            "includeif.gitdir:/x.path",
            "lfs.customtransfer.x.path",
            "merge.x.driver",
            "protocol.ext.allow",
            "remote.origin.promisor",
            "remote.origin.proxy",
            "remote.origin.uploadpack",
            "remote.origin.vcs",
            "remote.https://github.com/a/b.git.pushurl",
            "remote.git@github.com:a/b.url",
            "submodule.x.update",
            "unknown.setting",
            "url.ext::sh.insteadof",
        ] {
            assert!(!is_harmless(key), "{key}");
        }
        for key in [
            "core.repositoryformatversion",
            "branch.main.merge",
            "branch.a.b.vscode-merge-base",
            "remote.origin.url",
            "remote.a.b.fetch",
            "lfs.https://github.com/a/b.git/info/lfs.access",
            "user.email",
        ] {
            assert!(is_harmless(key), "{key}");
        }
    }

    #[test]
    fn git_1_an_address_of_github_is_https_or_ssh() {
        for address in [
            "https://github.com/moi/roman.git",
            "https://github.com/moi/roman",
            "https://moi:jeton@github.com/moi/roman.git",
            "git@github.com:moi/roman.git",
            "ssh://git@github.com/moi/roman.git",
            "ssh://git@ssh.github.com:443/moi/roman.git",
        ] {
            assert_eq!(on_github(address), Some("moi/roman"), "{address}");
            assert_eq!(shown(address), "github.com/moi/roman");
        }
        for address in [
            "",
            "http://github.com/moi/roman",
            "git://github.com/moi/roman",
            "https://github.com",
            "https://github.com.example.org/moi/roman",
            "https://github.com@example.org/moi/roman",
            "https://example.org/github.com/moi/roman",
            "https://ssh.github.com:443/moi/roman",
            "ext::sh -c id github.com:moi/roman",
            "-oProxyCommand=id@github.com:moi/roman",
            "https://github.com/moi/roman --upload-pack=id",
            "/tmp/roman",
            "file:///tmp/roman",
        ] {
            assert_eq!(on_github(address), None, "{address}");
        }
        assert_eq!(shown("https://moi:jeton@gitlab.com/moi/roman"), "gitlab.com/moi/roman");
        assert_eq!(shown("/tmp/roman"), "/tmp/roman");
    }
}
