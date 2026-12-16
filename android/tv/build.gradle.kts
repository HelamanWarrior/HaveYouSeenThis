plugins { id("com.android.application") }

android {
    namespace = "com.haveyouseenthis.tv"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.haveyouseenthis.tv"
        minSdk = 23
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        resValue("string", "default_site_url", providers.gradleProperty("hystSiteUrl").get())
    }
    signingConfigs {
        // A fixed key, so every new build installs over the previous one
        getByName("debug") {
            storeFile = rootProject.file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
