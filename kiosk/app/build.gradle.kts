plugins {
    id("com.android.application")
}

android {
    namespace = "dev.statpad.kiosk"
    compileSdk = 36

    defaultConfig {
        applicationId = "dev.statpad.kiosk"
        // The tablet runs Android 9 (API 28) and nothing else ever will.
        minSdk = 28
        targetSdk = 28
        versionCode = 1
        versionName = "0.1.0"
        // Empty means the tablet is its own host: the page and the code that
        // fetches its data are built into the app. tablet/provision.sh sets an
        // address instead when a PC is to serve the dashboard, as for the emulator.
        buildConfigField("String", "DEFAULT_DASHBOARD_URL", "\"\"")
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    lint {
        // Sideloaded onto one tablet, never published, so the store's minimum
        // target version does not apply.
        disable += "ExpiredTargetSdkVersion"
        abortOnError = false
    }
}

// The dashboard page and the host code are built into the app, so the tablet
// needs no other machine. Both come from ../host: the page as it is, the host
// code as one file made by "npm run bundle" (run "npm install" in host/ once).
val statpadAssets = layout.buildDirectory.dir("statpad-assets")

val bundleHost = tasks.register<Exec>("bundleHost") {
    workingDir = file("../../host")
    commandLine("npm", "run", "bundle")
    inputs.dir("../../host/lib")
    inputs.dir("../../host/tablet")
    inputs.file("../../host/package.json")
    outputs.file(statpadAssets.map { it.file("host/host.js") })
}

val copyPage = tasks.register<Sync>("copyPage") {
    from("../../host/public")
    into(statpadAssets.map { it.dir("public") })
}

android.sourceSets["main"].assets.srcDir("build/statpad-assets")

tasks.named("preBuild") { dependsOn(bundleHost, copyPage) }

dependencies {
    testImplementation("junit:junit:4.13.2")
}
