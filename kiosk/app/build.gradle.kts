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
        // PLACEHOLDER: 10.0.2.2 is how the emulator reaches the PC. The real
        // host address is set on the tablet by tablet/provision.sh.
        buildConfigField("String", "DEFAULT_DASHBOARD_URL", "\"http://10.0.2.2:8787/\"")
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

dependencies {
    testImplementation("junit:junit:4.13.2")
}
