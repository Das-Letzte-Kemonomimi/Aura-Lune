use super::*;

fn paths(list: &[&str]) -> Vec<PathBuf> {
    list.iter().map(PathBuf::from).collect()
}

#[test]
fn reads_mount_points_from_both_tables() {
    let mountinfo = "22 1 8:2 / / rw - ext4 /dev/sda2 rw\n\
        41 22 8:17 / /home/u/Music/My\\040Drive rw,nosuid shared:1 - exfat /dev/sdb1 rw\n";
    assert_eq!(
        mount_points(mountinfo, 4),
        paths(&["/", "/home/u/Music/My Drive"])
    );

    let fstab = "# /home/u/Music/old ext4\n\
        UUID=1 / ext4 defaults 0 1\n\
        UUID=2 none swap sw 0 0\n\
        nas:/music /home/u/Music/nas nfs noauto 0 0\n";
    assert_eq!(mount_points(fstab, 1), paths(&["/", "/home/u/Music/nas"]));
}

#[test]
fn remembers_drives_inside_the_library_and_reports_the_ones_that_left() {
    let roots = paths(&["/music"]);
    let mounted = paths(&["/", "/music", "/music/usb", "/elsewhere/drive"]);

    let first = survey(&BTreeSet::new(), &mounted, &[], &roots, |_| false);
    // Neither the library folder itself nor drives outside it need remembering.
    assert_eq!(
        first.remember,
        BTreeSet::from([PathBuf::from("/music/usb")])
    );
    assert!(first.absent.is_empty());

    let unplugged = survey(&first.remember, &paths(&["/"]), &[], &roots, |_| false);
    assert_eq!(unplugged.absent, paths(&["/music/usb"]));
    assert_eq!(unplugged.remember, first.remember);
}

#[test]
fn an_unmounted_fstab_entry_is_absent_without_ever_being_seen() {
    let listed = paths(&["/music/nas", "/backup"]);
    let found = survey(&BTreeSet::new(), &[], &listed, &paths(&["/music"]), |_| {
        false
    });
    assert_eq!(found.absent, paths(&["/music/nas"]));
}

#[test]
fn a_former_mount_point_with_files_of_its_own_is_an_ordinary_folder() {
    let remembered = BTreeSet::from([PathBuf::from("/music/usb")]);
    let found = survey(&remembered, &[], &[], &paths(&["/music"]), |_| true);
    assert!(found.remember.is_empty());
    assert!(found.absent.is_empty());
}
