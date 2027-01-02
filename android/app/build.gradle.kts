import javax.inject.Inject

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

// The one version of Zhuzhyk: the repo's root VERSION file ("1.2.3").
// versionCode = major*10000 + minor*100 + patch, so every release installs over the previous one.
val appVersion: String = rootProject.layout.projectDirectory.file("../VERSION").asFile.readText().trim().removePrefix("v")
val appVersionCode: Int = Regex("""^(\d+)\.(\d+)\.(\d+)""").find(appVersion)?.destructured
    ?.let { (major, minor, patch) -> major.toInt() * 10000 + minor.toInt() * 100 + patch.toInt() }
    ?: error("VERSION must start with MAJOR.MINOR.PATCH, got '$appVersion'")

// Release signing: CI passes the keystore through env (GitHub secrets). Without it (a developer's PC) the
// release build is signed with the local debug keystore, so `assembleRelease` always works.
val releaseKeystore: File? = System.getenv("ANDROID_KEYSTORE_FILE")?.takeIf { it.isNotBlank() }?.let(::File)

android {
    namespace = "com.zhuzhyk.tv"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.zhuzhyk.tv"
        minSdk = 28
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersion
    }

    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = releaseKeystore
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        debug {
            // -Ptrial: a second app next to the released one (its signature differs, so it cannot replace it)
            if (project.hasProperty("trial")) applicationIdSuffix = ".trial"
        }
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

/** Copies ../frontend into the APK assets as web/, so the UI ships offline inside the APK. */
abstract class CopyWebAssets : DefaultTask() {
    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val webDir: DirectoryProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @get:Inject
    abstract val fs: FileSystemOperations

    @TaskAction
    fun run() {
        fs.sync {
            from(webDir)
            into(outputDir.dir("web"))
            exclude("**/node_modules/**", "**/.DS_Store", "**/*.md")
        }
    }
}

val copyWebAssets = tasks.register<CopyWebAssets>("copyWebAssets") {
    webDir.set(rootProject.layout.projectDirectory.dir("../frontend"))
    outputDir.set(layout.buildDirectory.dir("generated/webassets"))
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyWebAssets, CopyWebAssets::outputDir)
    }
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.webkit)
    testImplementation("junit:junit:4.13.2")
}
