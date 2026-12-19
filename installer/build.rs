fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    let mut res = winresource::WindowsResource::new();
    res.set_icon("assets/icon.ico");
    res.set("ProductName", "Cold Fox");
    res.set("FileDescription", "Cold Fox installer");
    res.set("CompanyName", "Cold Fox");
    res.compile().expect("could not attach the icon");
}
