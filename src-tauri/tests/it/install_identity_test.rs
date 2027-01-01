mod install_kind {
    use auralune_desktop::updater::{
        InstallKind, can_self_install, classify_install, install_target,
    };
    use std::path::Path;

    const HOME: &str = "/home/u";

    #[test]
    fn appimage_from_install_sh_is_managed_when_writable() {
        let path = "/home/u/.local/share/auralune/auralune.AppImage";
        assert_eq!(
            classify_install(Some(path), Some(Path::new(HOME)), true, false),
            InstallKind::AppImageManaged,
            "{path}"
        );
    }

    #[test]
    fn read_only_or_foreign_appimage_is_not_self_updatable() {
        let managed = "/home/u/.local/share/auralune/auralune.AppImage";
        assert_eq!(
            classify_install(Some(managed), Some(Path::new(HOME)), false, false),
            InstallKind::AppImageOther
        );
        for path in [
            "/home/u/Downloads/Auralune.AppImage",
            "/home/u/.local/share/auralune/sub/auralune.AppImage",
            "/home/other/.local/share/auralune/auralune.AppImage",
            "/opt/auralune/auralune.AppImage",
        ] {
            assert_eq!(
                classify_install(Some(path), Some(Path::new(HOME)), true, false),
                InstallKind::AppImageOther,
                "{path}"
            );
        }
        assert_eq!(
            classify_install(Some(managed), None, true, false),
            InstallKind::AppImageOther
        );
    }

    #[test]
    fn without_appimage_the_build_profile_decides() {
        assert_eq!(
            classify_install(None, Some(Path::new(HOME)), true, false),
            InstallKind::System
        );
        assert_eq!(
            classify_install(Some(""), Some(Path::new(HOME)), true, true),
            InstallKind::DevServer
        );
    }

    #[test]
    fn only_managed_appimages_self_install() {
        assert!(can_self_install(InstallKind::AppImageManaged));
        assert!(!can_self_install(InstallKind::DevServer));
        assert!(!can_self_install(InstallKind::System));
        assert!(!can_self_install(InstallKind::AppImageOther));
        assert!(!can_self_install(InstallKind::Flatpak));

        assert_eq!(
            install_target(InstallKind::AppImageManaged, Some("/x/a.AppImage")),
            Some(Path::new("/x/a.AppImage").to_path_buf())
        );
        assert_eq!(install_target(InstallKind::DevServer, None), None);
        assert_eq!(install_target(InstallKind::System, None), None);
        assert_eq!(
            install_target(InstallKind::AppImageOther, Some("/x/a.AppImage")),
            None
        );
    }

    #[test]
    fn windows_install_classification_and_target() {
        use auralune_desktop::updater::{
            WINDOWS_NSIS_INSTALLER_NAME, WINDOWS_PORTABLE_ARCHIVE_NAME, WindowsFolder,
            classify_windows_install, install_target_for,
        };

        let portable = |writable| WindowsFolder::Portable { writable };
        for (folder, debug, expected) in [
            (portable(true), false, InstallKind::WindowsPortable),
            (portable(false), false, InstallKind::WindowsPortableReadOnly),
            (WindowsFolder::Installed, false, InstallKind::WindowsNsis),
            (WindowsFolder::Unmarked, true, InstallKind::DevServer),
            (
                WindowsFolder::Unmarked,
                false,
                InstallKind::WindowsPortableReadOnly,
            ),
        ] {
            assert_eq!(classify_windows_install(folder, debug), expected);
        }

        assert!(can_self_install(InstallKind::WindowsNsis));
        assert!(can_self_install(InstallKind::WindowsPortable));
        assert!(!can_self_install(InstallKind::WindowsPortableReadOnly));

        let local_app_data = Path::new("C:/Users/me/AppData/Local");
        assert_eq!(
            install_target_for(InstallKind::WindowsNsis, None, Some(local_app_data)).unwrap(),
            local_app_data
                .join("auralune")
                .join("updates")
                .join(WINDOWS_NSIS_INSTALLER_NAME)
        );
        assert_eq!(
            install_target_for(InstallKind::WindowsPortable, None, Some(local_app_data)).unwrap(),
            local_app_data
                .join("auralune")
                .join("updates")
                .join(WINDOWS_PORTABLE_ARCHIVE_NAME)
        );
        assert_eq!(
            install_target_for(
                InstallKind::WindowsPortableReadOnly,
                None,
                Some(local_app_data)
            ),
            None
        );
    }
}
