fn main() {
    // Imported DLLs come from System32 only, never from the folder the exe happens to be in
    // (Windows 10 1607 and newer). `main` does the same for libraries loaded later.
    println!("cargo:rustc-link-arg=/DEPENDENTLOADFLAG:0x800");
    println!("cargo:rerun-if-changed=assets/icon.ico");
    let mut res = winresource::WindowsResource::new();
    res.set_icon("assets/icon.ico");
    res.set("ProductName", "Cold Fox");
    res.set("FileDescription", "Cold Fox installer");
    res.set("CompanyName", "Cold Fox");
    res.compile().expect("could not attach the icon");
}
