fn main() {
    println!("cargo:rerun-if-changed=assets/icon.ico");
    winresource::WindowsResource::new()
        .set_icon("assets/icon.ico")
        .set("ProductName", "Lutin")
        .set("FileDescription", "Lutin Studio")
        .compile()
        .expect("Ressources Windows");
}
