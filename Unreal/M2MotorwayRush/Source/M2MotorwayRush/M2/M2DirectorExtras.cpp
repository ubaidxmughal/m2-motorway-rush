// M-2 Motorway Rush - cameras, rear-view mirror, pause menu, options, weather, fuel and service areas.
// Part of AM2Director (the rest is in M2Director.cpp).
#include "ProceduralMeshComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Components/PointLightComponent.h"
#include "Components/PoseableMeshComponent.h"
#include "M2Director.h"
#include "M2Road.h"
#include "M2Car.h"
#include "WheeledVehiclePawn.h"
#include "ChaosWheeledVehicleMovementComponent.h"
#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "Components/SceneCaptureComponent2D.h"
#include "Components/SpotLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/InputComponent.h"
#include "Engine/StaticMesh.h"
#include "Components/LightComponent.h"
#include "Components/SkyLightComponent.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/DirectionalLight.h"
#include "Engine/SkyLight.h"
#include "Engine/ExponentialHeightFog.h"
#include "Engine/PostProcessVolume.h"
#include "Engine/World.h"
#include "GameFramework/PlayerController.h"
#include "GameFramework/GameUserSettings.h"
#include "Kismet/GameplayStatics.h"
#include "Kismet/KismetSystemLibrary.h"
#include "Blueprint/WidgetLayoutLibrary.h"
#include "AudioDevice.h"
#include "EngineUtils.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

static constexpr float PetrolRs = 264.61f;
static constexpr float HiOctaneRs = 298.50f;

// ------------------------------------------------------------------------------------------------
// Names
// ------------------------------------------------------------------------------------------------

const TCHAR* AM2Director::CamName(EM2Cam M)
{
	switch (M)
	{
	case EM2Cam::Chase: return TEXT("Chase");
	case EM2Cam::FarChase: return TEXT("Far chase");
	case EM2Cam::Hood: return TEXT("Hood");
	case EM2Cam::Cockpit: return TEXT("Cockpit (first person)");
	case EM2Cam::Bumper: return TEXT("Bumper");
	case EM2Cam::TV: return TEXT("TV / roadside");
	default: return TEXT("?");
	}
}

const TCHAR* AM2Director::WeatherName(EM2Weather W)
{
	switch (W)
	{
	case EM2Weather::Day: return TEXT("Clear day");
	case EM2Weather::Sunset: return TEXT("Sunset");
	case EM2Weather::Night: return TEXT("Night");
	case EM2Weather::Fog: return TEXT("Fog");
	default: return TEXT("?");
	}
}

const TCHAR* AM2Director::FuelModeName(int32 M)
{
	return M == 0 ? TEXT("Auto (long routes)") : (M == 1 ? TEXT("On") : TEXT("Off"));
}

FString AM2Director::PauseItemText(EM2PauseItem Item) const
{
	switch (Item)
	{
	case EM2PauseItem::Resume: return TEXT("Resume");
	case EM2PauseItem::Restart: return TEXT("Restart race");
	case EM2PauseItem::Camera: return FString::Printf(TEXT("Camera:  < %s >"), CamName(CamMode));
	case EM2PauseItem::Mirror: return FString::Printf(TEXT("Rear-view mirror:  %s"), bMirrorOn ? TEXT("On") : TEXT("Off"));
	case EM2PauseItem::Volume: return FString::Printf(TEXT("Volume:  < %d%% >"), FMath::RoundToInt(MasterVolume * 100));
	case EM2PauseItem::Mute: return FString::Printf(TEXT("Sound:  %s"), bMuted ? TEXT("Muted") : TEXT("On"));
	case EM2PauseItem::Weather: return FString::Printf(TEXT("Time & weather:  < %s >"), WeatherName(Weather));
	case EM2PauseItem::Fullscreen: return TEXT("Toggle fullscreen");
	case EM2PauseItem::QuitToMenu: return TEXT("Quit to main menu");
	case EM2PauseItem::ExitGame: return TEXT("Exit game");
	default: return FString();
	}
}

// ------------------------------------------------------------------------------------------------
// Input
// ------------------------------------------------------------------------------------------------

void AM2Director::BindExtraKeys()
{
	if (!InputComponent) return;
	PrimaryActorTick.bTickEvenWhenPaused = true;
	auto Bind = [this](const FKey& Key, EInputEvent Ev, void (AM2Director::*Fn)(), bool bWhenPaused)
	{
		FInputKeyBinding& B = InputComponent->BindKey(Key, Ev, this, Fn);
		B.bConsumeInput = false;            // never steal keys from the car
		B.bExecuteWhenPaused = bWhenPaused;
	};
	Bind(EKeys::C, IE_Pressed, &AM2Director::OnCamera, false);
	Bind(EKeys::Gamepad_RightThumbstick, IE_Pressed, &AM2Director::OnCamera, false);
	Bind(EKeys::B, IE_Pressed, &AM2Director::OnMirror, false);
	Bind(EKeys::R, IE_Pressed, &AM2Director::OnReset, false);
	Bind(EKeys::Gamepad_FaceButton_Left, IE_Pressed, &AM2Director::OnReset, false);
	Bind(EKeys::Escape, IE_Pressed, &AM2Director::OnPause, true);
	Bind(EKeys::Gamepad_Special_Left, IE_Pressed, &AM2Director::OnPause, true);
	Bind(EKeys::M, IE_Pressed, &AM2Director::OnMute, true);
	Bind(EKeys::F, IE_Pressed, &AM2Director::OnFullscreen, true);
	Bind(EKeys::Five, IE_Pressed, &AM2Director::OnWeatherKey, false);
	Bind(EKeys::G, IE_Pressed, &AM2Director::OnFuelModeKey, false);
	Bind(EKeys::Q, IE_Pressed, &AM2Director::OnGlanceL, false);
	Bind(EKeys::Q, IE_Released, &AM2Director::OnGlanceUp, false);
	Bind(EKeys::E, IE_Pressed, &AM2Director::OnGlanceR, false);
	Bind(EKeys::E, IE_Released, &AM2Director::OnGlanceUp, false);
	Bind(EKeys::V, IE_Pressed, &AM2Director::OnLookBack, false);
	Bind(EKeys::V, IE_Released, &AM2Director::OnLookBackUp, false);
	Bind(EKeys::Gamepad_LeftShoulder, IE_Pressed, &AM2Director::OnLookBack, false);
	Bind(EKeys::Gamepad_LeftShoulder, IE_Released, &AM2Director::OnLookBackUp, false);
	for (const FKey& K : { EKeys::Up, EKeys::Gamepad_DPad_Up }) Bind(K, IE_Pressed, &AM2Director::OnUp, true);
	for (const FKey& K : { EKeys::Down, EKeys::Gamepad_DPad_Down }) Bind(K, IE_Pressed, &AM2Director::OnDown, true);
	for (const FKey& K : { EKeys::Left, EKeys::Gamepad_DPad_Left }) Bind(K, IE_Pressed, &AM2Director::OnLeft, true);
	for (const FKey& K : { EKeys::Right, EKeys::Gamepad_DPad_Right }) Bind(K, IE_Pressed, &AM2Director::OnRight, true);
	Bind(EKeys::Gamepad_FaceButton_Bottom, IE_Pressed, &AM2Director::OnPadA, true);
	// Enter must work in the pause menu too
	for (FInputKeyBinding& B : InputComponent->KeyBindings)
		if (B.Chord.Key == EKeys::Enter || B.Chord.Key == EKeys::Gamepad_Special_Right) B.bExecuteWhenPaused = true;
}

void AM2Director::OnCamera()
{
	if (bPaused) return;
	CamMode = (EM2Cam)(((int32)CamMode + 1) % (int32)EM2Cam::Count);
	TVSpotS = -1e9;
	Message(FString::Printf(TEXT("Camera: %s"), CamName(CamMode)), FLinearColor(0.7f, 0.9f, 1), 1.5f);
	SaveOptions();
}

void AM2Director::OnMirror()
{
	if (bPaused) return;
	bMirrorOn = !bMirrorOn;
	Message(bMirrorOn ? TEXT("Mirror on") : TEXT("Mirror off"), FLinearColor(0.7f, 0.9f, 1), 1.2f);
	SaveOptions();
}

void AM2Director::OnReset()
{
	if (bPaused || ResetCooldown > 0 || !Player) return;
	if (State != EM2RaceState::Racing && State != EM2RaceState::Finished) return;
	ResetCooldown = 1.5f;
	// nearest lane of our carriageway, or the bay if we are on a forecourt
	double X = -8.1, Best = 1e9;
	for (int32 L = 0; L < 3; ++L) if (FMath::Abs(PlayerX - LaneX(L)) < Best) { Best = FMath::Abs(PlayerX - LaneX(L)); X = LaneX(L); }
	TeleportPlayer(PlayerS, X);
	GhostTimer = 1.5f;
	Message(TEXT("Car reset"), FLinearColor(0.8f, 0.8f, 0.8f), 1.2f);
}

void AM2Director::OnPause() { SetPaused(!bPaused); }

void AM2Director::SetPaused(bool bOn)
{
	bPaused = bOn;
	if (bOn) PauseIndex = 0;
	UGameplayStatics::SetGamePaused(this, bOn);
}

void AM2Director::OnMute()
{
	bMuted = !bMuted;
	ApplyVolume();
	Message(bMuted ? TEXT("Sound muted") : TEXT("Sound on"), FLinearColor(0.8f, 0.8f, 0.8f), 1.2f);
	SaveOptions();
}

void AM2Director::OnFullscreen()
{
	UGameUserSettings* S = GEngine ? GEngine->GetGameUserSettings() : nullptr;
	if (!S) return;
	const bool bWindowed = S->GetFullscreenMode() == EWindowMode::Windowed;
	S->SetFullscreenMode(bWindowed ? EWindowMode::WindowedFullscreen : EWindowMode::Windowed);
	if (bWindowed) S->SetScreenResolution(S->GetDesktopResolution());
	else S->SetScreenResolution(FIntPoint(1600, 900));
	S->ApplyResolutionSettings(false);
}

void AM2Director::OnWeatherKey()
{
	if (bPaused) return;
	if (State == EM2RaceState::Racing && bAtPump) { OnPumpKey(5); return; }
	if (State != EM2RaceState::Menu && State != EM2RaceState::Finished) return;
	Weather = (EM2Weather)(((int32)Weather + 1) % (int32)EM2Weather::Count);
	ApplyWeather();
	SaveOptions();
}

void AM2Director::OnFuelModeKey()
{
	if (bPaused || (State != EM2RaceState::Menu && State != EM2RaceState::Finished)) return;
	FuelMode = (FuelMode + 1) % 3;
	SaveOptions();
}

void AM2Director::OnUp()
{
	if (bPaused) { PauseIndex = (PauseIndex + (int32)EM2PauseItem::Count - 1) % (int32)EM2PauseItem::Count; Play2D(TEXT("beep"), 0.25f, 1.4f); return; }
	if (State == EM2RaceState::Menu && !bTestMode) RouteIndex = (RouteIndex + Routes.Num() - 1) % Routes.Num();   // [DrivingTest] arrows drive in the yard
}

void AM2Director::OnDown()
{
	if (bPaused) { PauseIndex = (PauseIndex + 1) % (int32)EM2PauseItem::Count; Play2D(TEXT("beep"), 0.25f, 1.4f); return; }
	if (State == EM2RaceState::Menu && !bTestMode) RouteIndex = (RouteIndex + 1) % Routes.Num();   // [DrivingTest]
}

void AM2Director::OnLeft()  { if (bPaused) PauseActivate(-1); }
void AM2Director::OnRight() { if (bPaused) PauseActivate(1); }
void AM2Director::OnPadA()  { if (bPaused) PauseActivate(0); }

void AM2Director::PauseActivate(int32 Dir)
{
	const EM2PauseItem Item = (EM2PauseItem)PauseIndex;
	const int32 Step = Dir == 0 ? 1 : Dir;
	switch (Item)
	{
	case EM2PauseItem::Resume:
		if (Dir == 0) SetPaused(false);
		break;
	case EM2PauseItem::Restart:
		if (Dir == 0) { SetPaused(false); StartRoute(RouteIndex); }
		break;
	case EM2PauseItem::Camera:
		CamMode = (EM2Cam)(((int32)CamMode + (int32)EM2Cam::Count + Step) % (int32)EM2Cam::Count);
		TVSpotS = -1e9;
		break;
	case EM2PauseItem::Mirror:
		bMirrorOn = !bMirrorOn;
		break;
	case EM2PauseItem::Volume:
		MasterVolume = Dir == 0 ? (MasterVolume >= 0.99f ? 0.f : MasterVolume + 0.1f) : FMath::Clamp(MasterVolume + 0.1f * Dir, 0.f, 1.f);
		if (MasterVolume > 0.01f) bMuted = false;
		ApplyVolume();
		break;
	case EM2PauseItem::Mute:
		bMuted = !bMuted;
		ApplyVolume();
		break;
	case EM2PauseItem::Weather:
		Weather = (EM2Weather)(((int32)Weather + (int32)EM2Weather::Count + Step) % (int32)EM2Weather::Count);
		ApplyWeather();
		break;
	case EM2PauseItem::Fullscreen:
		if (Dir == 0) OnFullscreen();
		break;
	case EM2PauseItem::QuitToMenu:
		if (Dir == 0)
		{
			SetPaused(false);
			ClearWorld();
			UGameplayStatics::SetGlobalTimeDilation(this, 1.f);
			Stars = 0; Messages.Reset();
			State = EM2RaceState::Menu;
			if (Road) Road->BuildAround(RouteStartS());
			TeleportPlayer(RouteStartS(), -8.1);
		}
		break;
	case EM2PauseItem::ExitGame:
		if (Dir == 0) UKismetSystemLibrary::QuitGame(this, UGameplayStatics::GetPlayerController(this, 0), EQuitPreference::Quit, false);
		break;
	default: break;
	}
	SaveOptions();
}

// ------------------------------------------------------------------------------------------------
// Options file (Saved/M2Options.txt)
// ------------------------------------------------------------------------------------------------

void AM2Director::LoadOptions()
{
	TArray<FString> Lines;
	if (!FFileHelper::LoadFileToStringArray(Lines, *(FPaths::ProjectSavedDir() / TEXT("M2Options.txt")))) return;
	for (const FString& L : Lines)
	{
		FString K, V;
		if (!L.Split(TEXT("="), &K, &V)) continue;
		if (K == TEXT("camera")) CamMode = (EM2Cam)FMath::Clamp(FCString::Atoi(*V), 0, (int32)EM2Cam::Count - 1);
		else if (K == TEXT("mirror")) bMirrorOn = V == TEXT("1");
		else if (K == TEXT("volume")) MasterVolume = FMath::Clamp(FCString::Atof(*V), 0.f, 1.f);
		else if (K == TEXT("mute")) bMuted = V == TEXT("1");
		else if (K == TEXT("weather")) Weather = (EM2Weather)FMath::Clamp(FCString::Atoi(*V), 0, (int32)EM2Weather::Count - 1);
		else if (K == TEXT("fuel")) FuelMode = FMath::Clamp(FCString::Atoi(*V), 0, 2);
		else if (K == TEXT("traffic")) TrafficLevel = FMath::Clamp(FCString::Atoi(*V), 0, 2);
	}
}

void AM2Director::SaveOptions()
{
	const FString S = FString::Printf(TEXT("camera=%d\nmirror=%d\nvolume=%.2f\nmute=%d\nweather=%d\nfuel=%d\ntraffic=%d\n"),
		(int32)CamMode, bMirrorOn ? 1 : 0, MasterVolume, bMuted ? 1 : 0, (int32)Weather, FuelMode, TrafficLevel);
	FFileHelper::SaveStringToFile(S, *(FPaths::ProjectSavedDir() / TEXT("M2Options.txt")));
}

void AM2Director::ApplyVolume()
{
	if (UWorld* W = GetWorld())
	{
		FAudioDeviceHandle Dev = W->GetAudioDevice();
		if (Dev.IsValid()) Dev->SetTransientPrimaryVolume(bMuted ? 0.f : MasterVolume);
	}
}

// ------------------------------------------------------------------------------------------------
// Weather / time of day
// ------------------------------------------------------------------------------------------------

void AM2Director::ApplyWeather()
{
	struct FW { FRotator Sun; float SunI; FLinearColor SunC; float SkyI; float FogD; FLinearColor FogC; bool bNight; };
	static const FW Table[] = {
		{ FRotator(-38, 110, 0), 9.f,  FLinearColor(1.f, 0.97f, 0.92f), 1.0f, 0.012f, FLinearColor(0.45f, 0.55f, 0.7f), false },
		{ FRotator(-5, 95, 0),   6.f,  FLinearColor(1.f, 0.55f, 0.28f), 0.7f, 0.020f, FLinearColor(0.8f, 0.5f, 0.3f),  false },
		{ FRotator(-30, 200, 0), 0.6f, FLinearColor(0.55f, 0.65f, 1.f), 0.6f, 0.010f, FLinearColor(0.02f, 0.03f, 0.06f), true },
		{ FRotator(-45, 110, 0), 4.f,  FLinearColor(0.9f, 0.92f, 1.f),  1.0f, 0.090f, FLinearColor(0.7f, 0.72f, 0.75f), false },
	};
	const FW& P = Table[FMath::Clamp((int32)Weather, 0, 3)];
	UWorld* W = GetWorld();
	for (TActorIterator<ADirectionalLight> It(W); It; ++It)
	{
		It->SetActorRotation(P.Sun);
		if (ULightComponent* L = It->GetLightComponent()) { L->SetIntensity(P.SunI); L->SetLightColor(P.SunC); }
	if (CabinLight) { CabinLight->SetIntensity(P.bNight ? 0.05f : P.SunI * 0.09f); CabinLight->SetLightColor(FMath::Lerp(P.SunC, FLinearColor(0.9f, 0.95f, 1.f), 0.6f)); }
		break;
	}
	for (TActorIterator<ASkyLight> It(W); It; ++It)
	{
		if (USkyLightComponent* S = It->GetLightComponent()) { S->SetIntensity(P.SkyI); S->RecaptureSky(); }
		break;
	}
	for (TActorIterator<AExponentialHeightFog> It(W); It; ++It)
	{
		if (UExponentialHeightFogComponent* F = It->GetComponent()) { F->SetFogDensity(P.FogD); F->SetFogInscatteringColor(P.FogC); }
		break;
	}
	for (TActorIterator<APostProcessVolume> It(W); It; ++It)
	{
		if (!It->bUnbound) continue;
		FPostProcessSettings& S = It->Settings;
		// night: hold the exposure so the dark stays dark and headlights pop
		S.bOverride_AutoExposureMinBrightness = P.bNight;
		S.bOverride_AutoExposureMaxBrightness = P.bNight;
		S.AutoExposureMinBrightness = 1.5f;
		S.AutoExposureMaxBrightness = 1.5f;
		break;
	}
	AM2Car::SetNightAll(W, P.bNight);
	UpdateHeadlights();
}

void AM2Director::UpdateHeadlights()
{
	if (!Player) return;
	if (Headlights.Num() == 0)
	{
		for (float Side : { -1.f, 1.f })
		{
			USpotLightComponent* L = NewObject<USpotLightComponent>(Player);
			L->SetupAttachment(Player->GetRootComponent());
			L->RegisterComponent();
			L->SetRelativeLocationAndRotation(FVector(215, Side * 62, 70), FRotator(-4, Side * 2, 0));
			L->SetIntensityUnits(ELightUnits::Candelas);
			L->SetAttenuationRadius(9000);
			L->SetOuterConeAngle(30);
			L->SetInnerConeAngle(14);
			L->SetCastShadows(false);
			L->SetLightColor(FLinearColor(1.f, 0.95f, 0.85f));
			Headlights.Add(L);
		}
	}
	const bool bOn = Weather == EM2Weather::Night || Weather == EM2Weather::Fog;
	for (USpotLightComponent* L : Headlights)
	{
		L->SetVisibility(bOn);
		L->SetIntensity(Weather == EM2Weather::Night ? 1500.f : 600.f);
	}
}

// ------------------------------------------------------------------------------------------------
// Camera + mirror
// ------------------------------------------------------------------------------------------------

void AM2Director::SetupCamera()
{
	if (!Player) return;
	LoadOptions();
	FActorSpawnParameters P;
	P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	ViewCam = GetWorld()->SpawnActor<ACameraActor>(ACameraActor::StaticClass(), Player->GetActorTransform(), P);
	if (!ViewCam) return;
	ViewCam->GetCameraComponent()->bConstrainAspectRatio = false;
	ViewCam->GetCameraComponent()->SetFieldOfView(90);
	ChaseYaw = Player->GetActorRotation().Yaw;

	MirrorRT = NewObject<UTextureRenderTarget2D>(this);
	MirrorRT->ClearColor = FLinearColor::Black;
	MirrorRT->InitAutoFormat(1024, 300);
	MirrorRT->UpdateResourceImmediate(true);

	MirrorCap = NewObject<USceneCaptureComponent2D>(ViewCam);
	MirrorCap->SetupAttachment(ViewCam->GetRootComponent());
	MirrorCap->SetUsingAbsoluteLocation(true);
	MirrorCap->SetUsingAbsoluteRotation(true);
	MirrorCap->TextureTarget = MirrorRT;
	MirrorCap->CaptureSource = ESceneCaptureSource::SCS_FinalColorLDR;
	MirrorCap->FOVAngle = 55;
	MirrorCap->bCaptureEveryFrame = true;
	MirrorCap->bCaptureOnMovement = false;
	MirrorCap->bAlwaysPersistRenderingState = true;
	MirrorCap->HiddenActors.Add(Player);
	MirrorCap->ShowFlags.SetDynamicShadows(false);
	MirrorCap->ShowFlags.SetMotionBlur(false);
	MirrorCap->ShowFlags.SetVolumetricFog(false);
	MirrorCap->ShowFlags.SetLumenGlobalIllumination(false);
	MirrorCap->ShowFlags.SetLumenReflections(false);
	MirrorCap->ShowFlags.SetAmbientOcclusion(false);
	MirrorCap->RegisterComponent();

	BuildCockpit();

	ApplyVolume();
	ApplyWeather();
}

// First-person cockpit, ported from the browser game (cockpit.js / cockpitint.js): the CC-BY "Car interior" mesh
// is mirrored to right-hand drive and scaled to this car's cabin, the steering wheel turns with the steering,
// the car's own body is hidden (its shadow stays) and a painted bonnet sits in front of the windscreen.
void AM2Director::BuildCockpitClay()
{
	UStaticMesh* Body = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/interior/XJ220_3_default_0.XJ220_3_default_0"));
	UStaticMesh* Wheel = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/interior/weel_default_0.weel_default_0"));
	USceneComponent* Root = Player->GetRootComponent();
	const FBoxSphereBounds LB = Player->GetMesh()->CalcBounds(FTransform::Identity);
	const FBox CarBox = LB.GetBox();
	const double G = CarBox.Min.Z;                                   // ground under the car, cm
	const double Wm = FMath::Clamp(CarBox.GetSize().Y / 100.0, 1.6, 2.2);
	const double Hm = FMath::Clamp(CarBox.GetSize().Z / 100.0, 1.1, 1.9);
	const double Lm = FMath::Clamp(CarBox.GetSize().X / 100.0, 3.5, 5.5);

	// same fit as the web game: raw interior (forward -x, up y, LHD driver at +z) -> this cabin
	const double Fl = 0.2;
	const double Sy = FMath::Clamp((Hm - 0.07 - Fl) / 2.4, 0.4, 0.62) * 1.12, Sx = FMath::Clamp((Wm - 0.14) / 4.4, 0.3, 0.46) * 1.08, Sz = 0.38;
	const FVector RawC(-1.2778, 1.2388, 0.9318);                    // wheel centre, raw glTF metres
	const double WcX = RawC.Z * Sx, WcY = RawC.Y * Sy - 0.06, WcZ = RawC.X * Sz;   // web "final" frame (x right, y up, -z fwd)
	const double EyeZ = Lm * 0.03;
	const double Igz = EyeZ - 0.52 - WcZ;
	// Unreal car frame: X fwd = -z, Y right = x, Z up = y. Imported asset coords are raw (x, z, y) * 100.
	const FVector Scale(-Sz, Sx, Sy);
	const FVector Off(-Igz * 100.0, 0, Fl * 100.0 + G);
	CockpitEye = FVector(-EyeZ * 100.0 - 4.0, WcX * 100.0, (Fl + WcY + 0.36) * 100.0 + G);
	const FVector WheelC(-(RawC.X * Sz + Igz) * 100.0, RawC.Z * Sx * 100.0, (Fl + RawC.Y * Sy) * 100.0 + G);
	WheelAxis = FVector(-0.9064 * Sz, 0, 0.4223 * Sy).GetSafeNormal();

	auto Mat = [this](const FLinearColor& C, float Rough, float Metal = 0.f) { return AM2Road::MakeColorMaterial(Player, C, Rough, Metal); };
	auto MakeMesh = [&](UStaticMesh* Mesh, USceneComponent* Parent, UMaterialInterface* M) -> UStaticMeshComponent*
	{
		UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(Player);
		C->SetStaticMesh(Mesh);
		for (int32 i = 0; i < C->GetNumMaterials(); ++i) C->SetMaterial(i, M);
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		C->SetCastShadow(false);
		C->SetupAttachment(Parent);
		C->RegisterComponent();
		C->SetVisibility(false);
		DashParts.Add(C);
		return C;
	};
	if (Body)
	{
		UStaticMeshComponent* C = MakeMesh(Body, Root, Mat(FLinearColor(0.035f, 0.035f, 0.04f), 0.8f));
		C->SetRelativeLocation(Off);
		C->SetRelativeScale3D(Scale);
	}
	if (Wheel)
	{
		WheelPivot = NewObject<USceneComponent>(Player);
		WheelPivot->SetupAttachment(Root);
		WheelPivot->RegisterComponent();
		WheelPivot->SetRelativeLocation(WheelC);
		UStaticMeshComponent* C = MakeMesh(Wheel, WheelPivot, Mat(FLinearColor(0.012f, 0.012f, 0.012f), 0.55f));
		C->SetRelativeLocation(Off - WheelC);
		C->SetRelativeScale3D(Scale);
	}
	// painted bonnet ahead of the windscreen
	{
		UStaticMeshComponent* C = MakeMesh(AM2Road::Cube(), Root, Mat(FLinearColor(0.55f, 0.07f, 0.02f), 0.25f, 0.35f));
		const double X0 = 3.3 * Sz - Igz, X1 = Lm * 0.5;
		C->SetRelativeLocation(FVector((X0 + X1) * 50.0, 0, (Fl + 1.43 * Sy - 0.08) * 100.0 + G));
		C->SetRelativeRotation(FRotator(-7, 0, 0));
		C->SetRelativeScale3D(FVector(X1 - X0, Wm - 0.25, 0.08));
	}
	// the car still casts its shadow when its body is hidden in first person
	Player->GetMesh()->bCastHiddenShadow = true;
}

// First person in a real car interior: the Corolla's own textured cabin (right-hand drive, its fixed steering wheel
// cut out), a leather wheel that turns with the steering, gloved hands gripping it at ten-to-two and arms that follow.
// Positions are the browser game's OWN_COCKPIT.corolla values (web frame: x right, y up, -z forward, metres).
// The plane a glass slot really lies in: centre, facing normal (towards Eye), in-plane right / up axes and size (cm).
struct FM2GlassPlane { FVector C, N, R, Up; float W = 0, H = 0; bool bValid = false; };
static FM2GlassPlane SlotPlane(UStaticMeshComponent* Comp, const TCHAR* Slot, USceneComponent* Root, const FVector& Eye, float SideSign = 0.f)
{
	FM2GlassPlane G;
	UStaticMesh* SM = Comp ? Comp->GetStaticMesh() : nullptr;
	const FStaticMeshRenderData* RD = SM ? SM->GetRenderData() : nullptr;
	if (!RD || RD->LODResources.Num() == 0 || !Root) return G;
	int32 Mat = INDEX_NONE;
	const TArray<FStaticMaterial>& Mats = SM->GetStaticMaterials();
	for (int32 i = 0; i < Mats.Num(); ++i)
		if (Mats[i].MaterialSlotName.ToString().Equals(Slot, ESearchCase::IgnoreCase)
			|| (Mats[i].MaterialInterface && Mats[i].MaterialInterface->GetName().Equals(Slot, ESearchCase::IgnoreCase))) { Mat = i; break; }
	if (Mat == INDEX_NONE) return G;
	const FStaticMeshLODResources& LOD = RD->LODResources[0];
	const FTransform CT = Comp->GetComponentTransform(), RT = Root->GetComponentTransform();
	TArray<FVector> Pts; FVector NSum(0);
	for (const FStaticMeshSection& S : LOD.Sections)
	{
		if (S.MaterialIndex != Mat) continue;
		for (uint32 i = S.FirstIndex; i + 2 < S.FirstIndex + S.NumTriangles * 3; i += 3)
		{
			FVector T[3];
			for (int32 k = 0; k < 3; ++k)
				T[k] = RT.InverseTransformPosition(CT.TransformPosition(FVector(LOD.VertexBuffers.PositionVertexBuffer.VertexPosition(LOD.IndexBuffer.GetIndex(i + k)))));
			const FVector Cen = (T[0] + T[1] + T[2]) / 3.f;
			if (SideSign != 0.f && Cen.Y * SideSign <= 0.f) continue;
			FVector Nf = FVector::CrossProduct(T[1] - T[0], T[2] - T[0]);
			if (FVector::DotProduct(Nf, Eye - Cen) < 0.f) Nf = -Nf;   // count only the face looking at the driver
			NSum += Nf;
			Pts.Append(T, 3);
		}
	}
	if (Pts.Num() < 3 || NSum.IsNearlyZero()) return G;
	G.N = NSum.GetSafeNormal();
	G.R = FVector::CrossProduct(FVector::UpVector, G.N).GetSafeNormal();   // horizontal across the glass
	if (G.R.IsNearlyZero()) G.R = FVector::RightVector;
	G.Up = FVector::CrossProduct(G.N, G.R).GetSafeNormal();
	if (FVector::DotProduct(G.Up, FVector::UpVector) < 0.f) { G.Up = -G.Up; G.R = -G.R; }
	// extents in the glass plane; sit on the frontmost (driver-side) face
	float r0 = 1e9f, r1 = -1e9f, u0 = 1e9f, u1 = -1e9f, n1 = -1e9f;
	FVector O = Pts[0];
	for (const FVector& Pp : Pts)
	{
		const FVector D = Pp - O;
		r0 = FMath::Min(r0, (float)FVector::DotProduct(D, G.R)); r1 = FMath::Max(r1, (float)FVector::DotProduct(D, G.R));
		u0 = FMath::Min(u0, (float)FVector::DotProduct(D, G.Up)); u1 = FMath::Max(u1, (float)FVector::DotProduct(D, G.Up));
		n1 = FMath::Max(n1, (float)FVector::DotProduct(D, G.N));
	}
	G.C = O + G.R * ((r0 + r1) * 0.5f) + G.Up * ((u0 + u1) * 0.5f) + G.N * (n1 + 0.3f);
	G.W = r1 - r0; G.H = u1 - u0;
	G.bValid = G.W > 1.f && G.H > 1.f;
	return G;
}

void AM2Director::BuildCockpitMirrors(const FVector& Eye, TFunctionRef<FVector(double, double, double)> P)
{
	USceneComponent* Root = Player->GetRootComponent();
	UStaticMesh* Plane = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Plane.Plane"));
	if (!Plane) return;
	auto MirrorMat = [this](UTexture* Tex)
	{
		// M_M2Surface: emissive = Color * Tex * Emissive, so a dim lit base plus a self-lit picture
		UMaterialInstanceDynamic* M = AM2Road::MakeColorMaterial(this, FLinearColor(0.07f, 0.07f, 0.07f), 0.15f, 0.f, 13.5f);   // almost all self-lit: crisp, not washed out by the cabin light
		M->SetTextureParameterValue(TEXT("Tex"), Tex);
		M->SetScalarParameterValue(TEXT("UseTex"), 1.f);
		return M;
	};
	// glass: centre and size (m) from the models; faces the driver's eye; X scale negative = mirrored picture
	auto Glass = [&](const FVector& Centre, float WidthM, float HeightM, UTexture* Tex) -> UStaticMeshComponent*
	{
		UStaticMeshComponent* G = NewObject<UStaticMeshComponent>(Player);
		G->SetStaticMesh(Plane);
		G->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		G->SetCastShadow(false);
		G->SetupAttachment(Root);
		G->RegisterComponent();
		const FVector N = (Eye - Centre).GetSafeNormal();
		G->SetRelativeLocation(Centre);
		// plane: U runs along local X, V along local Y. X = horizontal (flipped: a mirror), Y = down, Z = towards the eye
		G->SetRelativeRotation(FRotationMatrix::MakeFromZY(N, -FVector::UpVector).Rotator());
		G->SetRelativeScale3D(FVector(-WidthM, HeightM, 1.f));
		G->SetMaterial(0, MirrorMat(Tex));
		G->SetVisibility(false);
		DashParts.Add(G);
		MirrorGlass.Add(G);
		return G;
	};
	// rear-view mirror (cabin "miror": x -0.11..0.11, y 1.14..1.19, rear face z -0.404)
	// a glass laid exactly over a model's glass slot: just behind its rear face, a touch smaller than its frame
	// lay the picture in the glass's own plane (same tilt as the real glass), a touch inside its frame
	auto FitGlass = [&](const FM2GlassPlane& Gp, UTexture* Tex, const FVector& FallbackC, float FW, float FH, float Inset = 0.92f) -> UStaticMeshComponent*
	{
		if (!Gp.bValid) return Glass(FallbackC, FW, FH, Tex);
		UStaticMeshComponent* Q = Glass(Gp.C, Gp.W * Inset / 100.f, Gp.H * Inset / 100.f, Tex);
		Q->SetRelativeRotation(FRotationMatrix::MakeFromZY(Gp.N, -Gp.Up).Rotator());
		return Q;
	};
	FitGlass(SlotPlane(CabinMesh, TEXT("miror"), Root, Eye), MirrorRT, P(0.0015, 1.1665, -0.398), 0.215, 0.052);
	// door mirrors (shell "mirror": |x| 0.83..1.01, y 0.98..1.09, rear face z -0.695), shell sits at +1.8 / +4.4 / -3.6 cm
	const FVector ShellOff(1.8, 4.4, -3.6);
	for (int32 i = 0; i < 2; ++i)
	{
		const float Sx = i == 0 ? -1.f : 1.f;   // 0 = left, 1 = right
		SideRT[i] = NewObject<UTextureRenderTarget2D>(this);
		SideRT[i]->ClearColor = FLinearColor::Black;
		SideRT[i]->InitAutoFormat(512, 320);
		SideRT[i]->UpdateResourceImmediate(true);
		USceneCaptureComponent2D* C = NewObject<USceneCaptureComponent2D>(Player);
		C->SetupAttachment(Root);
		C->TextureTarget = SideRT[i];
		C->CaptureSource = ESceneCaptureSource::SCS_FinalColorLDR;
		C->FOVAngle = 42;
		C->bCaptureEveryFrame = false;
		C->bCaptureOnMovement = false;
		C->bAlwaysPersistRenderingState = true;
		C->HiddenActors.Add(Player);
		C->ShowFlags.SetDynamicShadows(false);
		C->ShowFlags.SetMotionBlur(false);
		C->ShowFlags.SetVolumetricFog(false);
		C->ShowFlags.SetLumenGlobalIllumination(false);
		C->ShowFlags.SetLumenReflections(false);
		C->ShowFlags.SetAmbientOcclusion(false);
		C->RegisterComponent();
		C->SetRelativeLocation(P(Sx * 1.06, 1.03, -0.72) + ShellOff);
		C->SetRelativeRotation(FRotator(-2.f, 180.f - Sx * 11.f, 0.f));   // looks back and a little outward
		SideCap[i] = C;
		// the left door mirror can't be seen from the right-hand seat: it is drawn on screen instead (HUD)
		if (i == 1) FitGlass(SlotPlane(ShellMesh, TEXT("mirror"), Root, Eye, 1.f), SideRT[i], P(Sx * 0.922, 1.032, -0.686) + ShellOff, 0.17, 0.10, 0.74f);
	}
	// reversing camera: on the centre screen (cabin "screen": x -0.153..-0.002, y 0.749..0.837, z -0.697) while in R
	ReverseRT = NewObject<UTextureRenderTarget2D>(this);
	ReverseRT->ClearColor = FLinearColor::Black;
	ReverseRT->InitAutoFormat(320, 188);
	ReverseRT->UpdateResourceImmediate(true);
	ReverseCap = NewObject<USceneCaptureComponent2D>(Player);
	ReverseCap->SetupAttachment(Root);
	ReverseCap->TextureTarget = ReverseRT;
	ReverseCap->CaptureSource = ESceneCaptureSource::SCS_FinalColorLDR;
	ReverseCap->FOVAngle = 120;
	ReverseCap->bCaptureEveryFrame = false;
	ReverseCap->bCaptureOnMovement = false;
	ReverseCap->bAlwaysPersistRenderingState = true;
	ReverseCap->ShowFlags.SetMotionBlur(false);
	ReverseCap->ShowFlags.SetVolumetricFog(false);
	ReverseCap->ShowFlags.SetLumenReflections(false);
	ReverseCap->RegisterComponent();
	// the panel under the windscreen (scuttle) is black plastic on a real car; on the shell it is body paint, which
	// showed as an orange curve along the top of the dash. Overlay those body triangles in matte charcoal.
	if (ShellMesh)
	{
		UStaticMesh* SM = ShellMesh->GetStaticMesh();
		const FStaticMeshRenderData* RD = SM ? SM->GetRenderData() : nullptr;
		const int32 GlassMat = SM ? SM->GetMaterialIndex(TEXT("glass_1")) : INDEX_NONE;
		const int32 BodyMat = SM ? SM->GetMaterialIndex(TEXT("body")) : INDEX_NONE;
		if (RD && RD->LODResources.Num() > 0 && GlassMat != INDEX_NONE && BodyMat != INDEX_NONE)
		{
			const FStaticMeshLODResources& LOD = RD->LODResources[0];
			const FTransform CT = ShellMesh->GetComponentTransform(), RT = Root->GetComponentTransform();
			auto ForTris = [&](int32 Mat, TFunctionRef<void(const FVector*)> Fn)
			{
				for (const FStaticMeshSection& S : LOD.Sections)
				{
					if (S.MaterialIndex != Mat) continue;
					for (uint32 k = S.FirstIndex; k + 2 < S.FirstIndex + S.NumTriangles * 3; k += 3)
					{
						FVector T[3];
						for (int32 j = 0; j < 3; ++j)
							T[j] = RT.InverseTransformPosition(CT.TransformPosition(FVector(LOD.VertexBuffers.PositionVertexBuffer.VertexPosition(LOD.IndexBuffer.GetIndex(k + j)))));
						Fn(T);
					}
				}
			};
			// windscreen bottom edge: lowest point of the forward-facing glass ahead of the driver
			float ZBase = 1e9f, XBase = 0.f;
			ForTris(GlassMat, [&](const FVector* T)
			{
				const FVector Nf = FVector::CrossProduct(T[1] - T[0], T[2] - T[0]).GetSafeNormal();
				if ((T[0].X + T[1].X + T[2].X) / 3.f < Eye.X + 20.f || FMath::Abs(Nf.X) < 0.45f) return;
				for (int32 j = 0; j < 3; ++j) if (T[j].Z < ZBase) { ZBase = T[j].Z; XBase = T[j].X; }
			});
			TArray<FVector> V, N; TArray<int32> I;
			if (ZBase < 1e8f)
				ForTris(BodyMat, [&](const FVector* T)
				{
					const FVector Cen = (T[0] + T[1] + T[2]) / 3.f;
					FVector Nf = FVector::CrossProduct(T[1] - T[0], T[2] - T[0]).GetSafeNormal();
					if (FVector::DotProduct(Nf, Eye - Cen) < 0.f) Nf = -Nf;
					if (Nf.Z < 0.15f || FMath::Abs(Cen.Y) > 85.f) return;
					if (Cen.Z < ZBase - 25.f || Cen.Z > ZBase + 6.f) return;
					if (Cen.X < XBase - 40.f || Cen.X > XBase + 40.f) return;
					const int32 B0 = V.Num();
					for (int32 j = 0; j < 3; ++j) { V.Add(T[j] + Nf * 0.4f); N.Add(Nf); }
					I.Add(B0); I.Add(B0 + 1); I.Add(B0 + 2); I.Add(B0); I.Add(B0 + 2); I.Add(B0 + 1);
				});
			if (I.Num() > 0)
			{
				UProceduralMeshComponent* Scuttle = NewObject<UProceduralMeshComponent>(Player);
				Scuttle->SetupAttachment(Root);
				Scuttle->RegisterComponent();
				Scuttle->CreateMeshSection(0, V, I, N, TArray<FVector2D>(), TArray<FColor>(), TArray<FProcMeshTangent>(), false);
				Scuttle->SetMaterial(0, AM2Road::MakeColorMaterial(Player, FLinearColor(0.03f, 0.03f, 0.032f), 0.8f, 0.f));
				Scuttle->SetCollisionEnabled(ECollisionEnabled::NoCollision);
				Scuttle->SetCastShadow(false);
				DashParts.Add(Scuttle);
			}
			UE_LOG(LogTemp, Log, TEXT("M2 scuttle: base z %.1f x %.1f, %d tris"), ZBase, XBase, I.Num() / 6);
		}
	}

	// mounted in the boot lid above the number plate: tucked inside the body (near clip skips the panel around it),
	// so the top of the rear bumper shows along the bottom of the picture like a real reversing camera
	ReverseCap->SetRelativeLocation(P(0.0, 0.90, 2.08) + ShellOff);
	ReverseCap->SetRelativeRotation(FRotator(-38.f, 180.f, 0.f));
	ReverseCap->bOverride_CustomNearClippingPlane = true;
	ReverseCap->CustomNearClippingPlane = 26.f;
	ReverseCap->HiddenComponents.Add(CabinMesh);
	ReverseScreen = FitGlass(SlotPlane(CabinMesh, TEXT("screen"), Root, Eye), ReverseRT, P(-0.0775, 0.793, -0.690), 0.150, 0.088);
}

void AM2Director::BuildCockpit()
{
	// ready-made right-hand-drive Corolla E180 cabin + its own steering wheel (tools/export-unreal-interior.mjs):
	// car frame in metres, ground at y = 0, forward -Z, the wheel re-centred on its hub
	UStaticMesh* Shell = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/web/rhd_cabin/rhd_cabin.rhd_cabin"));
	UStaticMesh* Wheel = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/web/rhd_wheel/rhd_wheel.rhd_wheel"));
	if (!Shell || !Wheel) { BuildCockpitClay(); return; }

	USceneComponent* Root = Player->GetRootComponent();
	const double G = Player->GetMesh()->CalcBounds(FTransform::Identity).GetBox().Min.Z;   // ground under the car (cm)
	auto P = [G](double X, double Y, double Z) { return FVector(-Z * 100.0, X * 100.0, Y * 100.0 + G); };
	UMaterialInterface* Trim = AM2Road::MakeColorMaterial(Player, FLinearColor(0.035f, 0.035f, 0.038f), 0.55f);
	auto Prim = [&](UStaticMeshComponent* C, USceneComponent* Parent)
	{
		C->bDisallowNanite = true;
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		C->SetCastShadow(false);
		C->SetupAttachment(Parent);
		C->RegisterComponent();
		C->SetVisibility(false);
		// untextured body-colour trim -> charcoal: every slot of it (the dash top strip is one of several main_paint slots)
		for (int32 Mi = 0; Mi < C->GetNumMaterials(); ++Mi)
		{
			const UMaterialInterface* MI = C->GetMaterial(Mi);
			const FString SlotName = C->GetMaterialSlotNames().IsValidIndex(Mi) ? C->GetMaterialSlotNames()[Mi].ToString() : FString();
			if (SlotName.StartsWith(TEXT("main_paint")) || (MI && MI->GetName().StartsWith(TEXT("main_paint")))) C->SetMaterial(Mi, Trim);
		}
		DashParts.Add(C);
		return C;
	};
	UStaticMeshComponent* ShellC = NewObject<UStaticMeshComponent>(Player);
	ShellC->SetStaticMesh(Shell);
	Prim(ShellC, Root);
	ShellC->SetRelativeLocationAndRotation(FVector(0, 0, G), FRotator(0, 90, 0));
	CabinMesh = ShellC;
	// the roof and pillars shade the dashboard (a flat-lit cabin looks fake)
	ShellC->SetCastShadow(true);
	// the cabin's own headliner is a flat slab hanging below the real roofline: hidden, the body's roof is the
	// headliner instead (M_PaintHeadliner shows fabric on its inside)
	if (UMaterialInterface* Invisible = M2Load<UMaterialInterface>(TEXT("/Game/M2/Materials/M_Invisible.M_Invisible")))
	{
		const int32 Liner = ShellC->GetMaterialIndex(TEXT("fabric_high"));
		if (Liner != INDEX_NONE) ShellC->SetMaterial(Liner, Invisible);
	}
	// the car around the cabin: the Corolla's own body (roof, pillars, door frames, glass, bonnet), interior removed
	// (tools/export-unreal-shell.mjs). Painted to match the player's car seen from outside.
	if (UStaticMesh* Body = M2Load<UStaticMesh>(TEXT("/Game/M2/Models/web/corolla_shell/corolla_shell.corolla_shell")))
	{
		UStaticMeshComponent* B = NewObject<UStaticMeshComponent>(Player);
		B->SetStaticMesh(Body);
		Prim(B, Root);
		B->SetRelativeLocationAndRotation(FVector(1.8, 4.4, G - 3.6), FRotator(0, 90, 0));   // lines its wheel up with the cabin's
		ShellMesh = B;
		B->SetCastShadow(true);
		const int32 Paint = B->GetMaterialIndex(TEXT("body"));
		UMaterialInterface* Base = M2Load<UMaterialInterface>(TEXT("/Game/M2/Materials/M_PaintHeadliner.M_PaintHeadliner"));
		if (Paint != INDEX_NONE && Base)
		{
			UMaterialInstanceDynamic* M = UMaterialInstanceDynamic::Create(Base, Player);
			M->SetVectorParameterValue(TEXT("Paint"), FLinearColor(0.035f, 0.035f, 0.037f));   // outside (seen only from the seat: bonnet edge, mirror caps): dark, no orange curve over the dash
			M->SetVectorParameterValue(TEXT("Headliner"), FLinearColor(0.62f, 0.59f, 0.54f));    // inside: light grey fabric
			B->SetMaterial(Paint, M);
		}
		else if (Paint != INDEX_NONE) B->SetMaterial(Paint, AM2Road::MakeColorMaterial(Player, FLinearColor(0.75f, 0.16f, 0.03f), 0.3f, 0.f));
	}
	// soft daylight coming in through the glass: a shadowless fill in the middle of the cabin (only seen from inside)
	CabinLight = NewObject<UPointLightComponent>(Player);
	CabinLight->SetupAttachment(Root);
	CabinLight->RegisterComponent();
	CabinLight->SetRelativeLocation(P(0.05, 1.05, -0.05));
	CabinLight->SetIntensityUnits(ELightUnits::Candelas);
	CabinLight->SetAttenuationRadius(230.f);
	CabinLight->SetSourceRadius(45.f);
	CabinLight->SetSoftSourceRadius(80.f);
	CabinLight->SetCastShadows(false);
	CabinLight->SetLightColor(FLinearColor(0.95f, 0.97f, 1.f));
	CabinLight->SetVisibility(false);

	CockpitEye = P(0.359, 1.11, 0.0);   // seated a touch lower: more road, less roof
	BuildCockpitMirrors(CockpitEye, P);
	const FVector WheelC = P(0.3591, 0.8386, -0.553);
	WheelAxis = FVector(-0.9717, -0.0331, 0.2340).GetSafeNormal();   // towards the driver
	WheelPivot = NewObject<USceneComponent>(Player);
	WheelPivot->SetupAttachment(Root);
	WheelPivot->RegisterComponent();
	WheelPivot->SetRelativeLocation(WheelC);
	UStaticMeshComponent* W = NewObject<UStaticMeshComponent>(Player);
	W->SetStaticMesh(Wheel);
	Prim(W, WheelPivot);
	W->SetRelativeRotation(FRotator(0, 90, 0));

	// grip points on the rim at ten-to-two, in the wheel pivot's frame (they turn with the wheel)
	const FVector Up = (FVector::UpVector - WheelAxis * FVector::DotProduct(FVector::UpVector, WheelAxis)).GetSafeNormal();
	const FVector Right = FVector::CrossProduct(WheelAxis, Up).GetSafeNormal() * (FVector::DotProduct(FVector::CrossProduct(WheelAxis, Up), FVector::RightVector) < 0 ? -1.0 : 1.0);
	// rim radius measured from the wheel model (half its width across the wheel), so the hands sit on the rim itself
	double RimR = 19.0;
	if (Wheel)
	{
		const FBox B = Wheel->GetBoundingBox();
		const FTransform WT = W->GetRelativeTransform();
		const FVector Cn = WT.TransformPosition(B.GetCenter());
		double Mx = 0;
		for (int32 c = 0; c < 8; ++c)
		{
			const FVector Corner((c & 1) ? B.Max.X : B.Min.X, (c & 2) ? B.Max.Y : B.Min.Y, (c & 4) ? B.Max.Z : B.Min.Z);
			Mx = FMath::Max(Mx, FMath::Abs(FVector::DotProduct(WT.TransformPosition(Corner) - Cn, Right)));
		}
		if (Mx > 10.0 && Mx < 30.0) RimR = Mx - 1.6;   // centre of the rim's tube
		UE_LOG(LogTemp, Log, TEXT("M2 wheel rim radius %.1f cm"), RimR);
	}
	for (int32 Side = 0; Side < 2; ++Side)
	{
		const double Sg = Side == 0 ? -1.0 : 1.0, A = FMath::DegreesToRadians(20.0);   // a quarter-to-three grip, like a real driver
		GripRel[Side] = (Right * Sg * FMath::Cos(A) + Up * FMath::Sin(A)) * RimR;
	}

	// the driver: Unreal's ready-rigged mannequin, head and legs hidden, arms posed by IK every frame
	if (USkeletalMesh* Manny = M2Load<USkeletalMesh>(TEXT("/Game/Characters/Mannequins/Meshes/SKM_Manny_Simple.SKM_Manny_Simple")))
	{
		Driver = NewObject<UPoseableMeshComponent>(Player);
		Driver->SetSkinnedAssetAndUpdate(Manny);
		Driver->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Driver->SetCastShadow(false);
		Driver->bDisallowNanite = true;
		Driver->SetupAttachment(Root);
		Driver->RegisterComponent();
		Driver->SetRelativeRotation(FRotator(0, 90, 0));
		const FVector HeadCS = Driver->GetBoneLocationByName(TEXT("head"), EBoneSpaces::ComponentSpace);
		const FVector HeadTarget = CockpitEye + FVector(7, 0, -12);   // leaning a little towards the wheel (head is hidden)
		Driver->SetRelativeLocation(HeadTarget - FRotator(0, 90, 0).RotateVector(HeadCS));
		Driver->SetBoneScaleByName(TEXT("neck_01"), FVector(0.001), EBoneSpaces::ComponentSpace);
		Driver->SetBoneScaleByName(TEXT("thigh_l"), FVector(0.001), EBoneSpaces::ComponentSpace);
		Driver->SetBoneScaleByName(TEXT("thigh_r"), FVector(0.001), EBoneSpaces::ComponentSpace);
		Driver->SetVisibility(false);
		DashParts.Add(Driver);
	}
	Player->GetMesh()->bCastHiddenShadow = true;
}

void AM2Director::UpdateArms()
{
	if (!WheelPivot || !Driver) return;
	const FTransform PivotW = WheelPivot->GetComponentTransform();
	for (const TCHAR* B : { TEXT("neck_01"), TEXT("thigh_l"), TEXT("thigh_r") })
		Driver->SetBoneScaleByName(B, FVector(0.001), EBoneSpaces::ComponentSpace);
	const FQuat CarQ = Player->GetActorQuat();
	for (int32 Side = 0; Side < 2; ++Side)
	{
		const double Sg = Side == 0 ? -1.0 : 1.0;
		const TCHAR* Sx = Side == 0 ? TEXT("l") : TEXT("r");
		const FName UpperN(*FString::Printf(TEXT("upperarm_%s"), Sx)), LowerN(*FString::Printf(TEXT("lowerarm_%s"), Sx)), HandN(*FString::Printf(TEXT("hand_%s"), Sx));
		Driver->ResetBoneTransformByName(UpperN);
		Driver->ResetBoneTransformByName(LowerN);
		Driver->ResetBoneTransformByName(HandN);
		// a slightly longer upper arm (off screen) so the hands reach the rim from a natural seat; forearm and hand stay life-size
		Driver->SetBoneScaleByName(UpperN, FVector(1.13), EBoneSpaces::ComponentSpace);
		Driver->SetBoneScaleByName(LowerN, FVector(1.0), EBoneSpaces::ComponentSpace);
		Driver->SetBoneScaleByName(HandN, FVector(1.0), EBoneSpaces::ComponentSpace);
		const FVector S = Driver->GetBoneLocationByName(UpperN, EBoneSpaces::WorldSpace);
		const FVector E0 = Driver->GetBoneLocationByName(LowerN, EBoneSpaces::WorldSpace);
		const FVector H0 = Driver->GetBoneLocationByName(HandN, EBoneSpaces::WorldSpace);
		const double L1 = (E0 - S).Size(), L2 = (H0 - E0).Size();
		const FVector Grip = PivotW.TransformPosition(GripRel[Side]);
		const FVector Out = (Grip - PivotW.GetLocation()).GetSafeNormal();
		const FVector AxisW = PivotW.TransformVectorNoScale(WheelAxis);   // towards the driver
		const FVector UpW = CarQ.GetUpVector();
		const FVector Tup = (UpW - AxisW * FVector::DotProduct(UpW, AxisW) - Out * FVector::DotProduct(UpW, Out)).GetSafeNormal(); // along the rim, towards 12
		const FVector T = Grip + AxisW * 7.0 + Out * 2.5 - Tup * 1.5;     // wrist: just below and behind the grip, outside the rim
		FVector D = T - S;
		const double Dist = FMath::Clamp(D.Size(), 5.0, L1 + L2 - 0.1);
		D = D.GetSafeNormal();
		const FVector PoleW = CarQ.RotateVector(FVector(0, Sg * 0.8, -1));
		const FVector Pole = (PoleW - D * FVector::DotProduct(PoleW, D)).GetSafeNormal();
		const double A = (L1 * L1 - L2 * L2 + Dist * Dist) / (2 * Dist);
		const FVector E = S + D * A + Pole * FMath::Sqrt(FMath::Max(0.0, L1 * L1 - A * A));
		auto Aim = [this](FName Bone, const FVector& From, const FVector& CurTo, const FVector& NewTo)
		{
			const FQuat Q = FQuat::FindBetweenNormals((CurTo - From).GetSafeNormal(), (NewTo - From).GetSafeNormal());
			Driver->SetBoneRotationByName(Bone, (Q * Driver->GetBoneRotationByName(Bone, EBoneSpaces::WorldSpace).Quaternion()).Rotator(), EBoneSpaces::WorldSpace);
		};
		Aim(UpperN, S, E0, E);
		const FVector E1 = Driver->GetBoneLocationByName(LowerN, EBoneSpaces::WorldSpace);
		Aim(LowerN, E1, Driver->GetBoneLocationByName(HandN, EBoneSpaces::WorldSpace), T);
		// hand: fingers point across the rim, towards the wheel centre
		const FVector H1 = Driver->GetBoneLocationByName(HandN, EBoneSpaces::WorldSpace);
		const FVector Mid = Driver->GetBoneLocationByName(*FString::Printf(TEXT("middle_01_%s"), Sx), EBoneSpaces::WorldSpace);
		// hand: knuckles reach over the rim (forward), angled a little in towards the hub
		// hand points up along the rim and a little forward; thumb side on top
		Aim(HandN, H1, Mid, H1 + (-AxisW * 0.8 + Tup * 0.35 - Out * 0.2).GetSafeNormal() * 10.0);
		{
			const FVector H2 = Driver->GetBoneLocationByName(HandN, EBoneSpaces::WorldSpace);
			const FVector Fd = (Driver->GetBoneLocationByName(*FString::Printf(TEXT("middle_01_%s"), Sx), EBoneSpaces::WorldSpace) - H2).GetSafeNormal();
			const FVector Across = (Driver->GetBoneLocationByName(*FString::Printf(TEXT("index_01_%s"), Sx), EBoneSpaces::WorldSpace)
				- Driver->GetBoneLocationByName(*FString::Printf(TEXT("pinky_01_%s"), Sx), EBoneSpaces::WorldSpace)).GetSafeNormal();
			// index knuckle should sit on top (towards 12 o'clock / up) — roll the hand about its own pointing axis
			FVector Want = Tup - Fd * FVector::DotProduct(Tup, Fd);
			FVector Have = Across - Fd * FVector::DotProduct(Across, Fd);
			if (Want.Normalize() && Have.Normalize())
			{
				const double Ang = FMath::Atan2(FVector::DotProduct(FVector::CrossProduct(Have, Want), Fd), FVector::DotProduct(Have, Want));
				const FQuat Cur = Driver->GetBoneRotationByName(HandN, EBoneSpaces::WorldSpace).Quaternion();
				Driver->SetBoneRotationByName(HandN, (FQuat(Fd, Ang) * Cur).Rotator(), EBoneSpaces::WorldSpace);
			}
		}
		// fingers wrap round the rim: each joint curls towards the palm (palm faces forward, onto the rim). Done every
		// frame because the poseable mesh re-initialises its pose after setup.
		const FVector FingerDir = (Driver->GetBoneLocationByName(*FString::Printf(TEXT("middle_01_%s"), Sx), EBoneSpaces::WorldSpace) - H1).GetSafeNormal();
		const FVector PalmW = -Out;   // the palm faces the hub and forward: fingers wrap the rim from outside to front
		const FVector Palm = (PalmW - FingerDir * FVector::DotProduct(PalmW, FingerDir)).GetSafeNormal();
		const FVector CurlAxis = FVector::CrossProduct(FingerDir, Palm).GetSafeNormal();
		for (const TCHAR* F : { TEXT("index"), TEXT("middle"), TEXT("ring"), TEXT("pinky"), TEXT("thumb") })
			for (int32 J = 1; J <= 3; ++J)
			{
				const FName Bone(*FString::Printf(TEXT("%s_%02d_%s"), F, J, Sx));
				Driver->ResetBoneTransformByName(Bone);
			}
		for (const TCHAR* F : { TEXT("index"), TEXT("middle"), TEXT("ring"), TEXT("pinky"), TEXT("thumb") })
			for (int32 J = 1; J <= 3; ++J)
			{
				const bool bThumb = FCString::Strcmp(F, TEXT("thumb")) == 0;
				const FName Bone(*FString::Printf(TEXT("%s_%02d_%s"), F, J, Sx));
				const double Deg = bThumb ? (J == 1 ? 10.0 : 25.0) : (J == 1 ? 50.0 : 55.0);
				const FQuat Cur = Driver->GetBoneRotationByName(Bone, EBoneSpaces::WorldSpace).Quaternion();
				Driver->SetBoneRotationByName(Bone, (FQuat(CurlAxis, FMath::DegreesToRadians(Deg)) * Cur).Rotator(), EBoneSpaces::WorldSpace);
			}
		static int32 DbgN = 0;
		if (DbgN < 6 && GFrameCounter % 120 == 0) { ++DbgN; UE_LOG(LogTemp, Display, TEXT("M2 arm %s: shoulder->grip %.1f reach %.1f wrist miss %.1f"), Sx, (Grip - S).Size(), L1 + L2, (Driver->GetBoneLocationByName(HandN, EBoneSpaces::WorldSpace) - T).Size()); }
	}
}

void AM2Director::UpdateCamera(float RealDt)
{
	if (!Player) return;
	if (!ViewCam) { SetupCamera(); if (!ViewCam) return; }
	if (bTestMode && CamMode == EM2Cam::TV) CamMode = EM2Cam::Chase;   // [DrivingTest] no roadside TV spots in the yard
	APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0);
	if (PC && PC->GetViewTarget() != ViewCam) PC->SetViewTarget(ViewCam);

	// remove the template's MPH widget once the controller has made it
	if (++FrameCount % 30 == 0 && FrameCount < 600) UWidgetLayoutLibrary::RemoveAllWidgets(this);
	ResetCooldown = FMath::Max(0.f, ResetCooldown - RealDt);

	const FTransform CarT = Player->GetActorTransform();
	const FVector CarLoc = CarT.GetLocation();
	const FRotator CarRot = CarT.Rotator();
	const float Dt = FMath::Clamp(RealDt, 0.001f, 0.05f);
	const float SpeedF = FMath::Clamp(FMath::Abs(PlayerSpeed) / 70.f, 0.f, 1.f);
	const bool bNitroOn = bNitroHeld && Nitro > 0 && Move && Move->GetThrottleInput() > 0.1f && State == EM2RaceState::Racing;

	// glance (Q/E), look back (V), right stick
	float TargetLook = bLookBack ? 180.f : GlanceInput * 75.f;
	if (PC && !bLookBack && GlanceInput == 0) TargetLook += PC->GetInputAnalogKeyState(EKeys::Gamepad_RightX) * 110.f;
	LookYaw = FMath::FInterpTo(LookYaw, TargetLook, Dt, 9.f);

	// knocks shake the camera
	const float Decel = (LastSpeedForShake - PlayerSpeed) / Dt;
	if (Decel > 25.f) CamShake = FMath::Min(1.f, CamShake + Decel / 120.f);
	LastSpeedForShake = PlayerSpeed;
	CamShake = FMath::Max(0.f, CamShake - Dt * 2.2f);

	const UWorld* W = GetWorld();
	const float T = W ? W->GetRealTimeSeconds() : 0.f;
	FVector Loc;
	FRotator Rot;
	float Fov = 90;

	switch (CamMode)
	{
	case EM2Cam::Chase:
	case EM2Cam::FarChase:
	{
		const bool bFar = CamMode == EM2Cam::FarChase;
		ChaseYaw += FMath::FindDeltaAngleDegrees(ChaseYaw, CarRot.Yaw) * FMath::Min(1.f, Dt * 6.f);
		ChasePitch = FMath::FInterpTo(ChasePitch, CarRot.Pitch * 0.6f, Dt, 4.f);
		float Dist = (bFar ? 1050.f : 600.f) + SpeedF * 70.f;
		float H = bFar ? 360.f : 200.f;
		if (bTestMode) { H += TestCamLift; Dist = FMath::Max(140.f, Dist - TestCamLift * 0.3f); }   // [DrivingTest] higher view over the yard (Z)
		const FRotator Orbit(0, ChaseYaw + LookYaw, 0);
		Loc = CarLoc + Orbit.RotateVector(FVector(-Dist, 0, H));
		Loc.Z -= FMath::Sin(FMath::DegreesToRadians(ChasePitch)) * Dist;
		const FVector Target = CarLoc + FVector(0, 0, 85) + Orbit.RotateVector(FVector(260, 0, 0));
		Rot = (Target - Loc).Rotation();
		Fov = 80.f + SpeedF * 14.f + (bNitroOn ? 8.f : 0.f);
		break;
	}
	case EM2Cam::Hood:
	case EM2Cam::Cockpit:
	case EM2Cam::Bumper:
	{
		const float Steer = Move ? Move->GetSteeringInput() : 0.f;
		if (CamMode == EM2Cam::Cockpit)
		{
			// head: tiny road bob, sway, looks into turns, leans back under acceleration
			const float Amp = FMath::Clamp(FMath::Abs(PlayerSpeed) / 28.f, 0.f, 1.f);
			CockpitBob = (FMath::Sin(T * 11.3f) * 0.16f + FMath::Sin(T * 29.7f) * 0.09f + FMath::Sin(T * 47.1f) * 0.06f) * Amp;
			const float Sway = FMath::Sin(T * 5.1f) * 0.12f * Amp;
			Loc = CarT.TransformPosition(CockpitEye + FVector(0, Sway, CockpitBob));
			const float Lean = FMath::Clamp(Decel * 0.05f, -1.2f, 1.2f);
			const float IntoTurn = Steer * 4.f * FMath::Min(1.f, FMath::Abs(PlayerSpeed) / 8.f);
			Rot = (CarT.GetRotation() * FRotator(-5.f + Lean, LookYaw + IntoTurn, -Steer * 0.6f).Quaternion()).Rotator();
			Fov = 88.f + FMath::Min(8.f, FMath::Abs(PlayerSpeed) * 0.1f) + (bNitroOn ? 6.f : 0.f);
		}
		else
		{
			const FVector Off = CamMode == EM2Cam::Hood ? FVector(75, 0, 122) : FVector(238, 0, 52);
			Loc = CarT.TransformPosition(Off);
			Rot = (CarT.GetRotation() * FRotator(-2.f, LookYaw, 0).Quaternion()).Rotator();
			Rot.Roll *= 0.6f;
			Fov = 86.f + SpeedF * 10.f + (bNitroOn ? 6.f : 0.f);
		}
		break;
	}
	case EM2Cam::TV:
	{
		const FM2RoadData& R = FM2RoadData::Get();
		if (TVSpotS < PlayerS - 4500 || TVSpotS > PlayerS + 30000)
		{
			TVSpotS = PlayerS + 13000 + FMath::Max(0.f, PlayerSpeed) * 150.f;
			const double Side = Rng.FRand() < 0.6f ? -21.0 : -0.2;
			TVSpot = R.Point(TVSpotS, Side, Side < -10 ? 260 : 420);
		}
		Loc = TVSpot;
		const FVector Target = CarLoc + FVector(0, 0, 70);
		Rot = (Target - Loc).Rotation();
		const float D = FVector::Dist(Loc, Target);
		Fov = FMath::Clamp(FMath::RadiansToDegrees(2.f * FMath::Atan(700.f / FMath::Max(D, 1.f))), 10.f, 75.f);
		break;
	}
	default: break;
	}

	// road buzz at speed + knocks
	const float Buzz = 0.06f * SpeedF + CamShake * 2.5f;
	Rot.Pitch += FMath::PerlinNoise1D(T * 11.f) * Buzz;
	Rot.Yaw += FMath::PerlinNoise1D(T * 9.f + 40.f) * Buzz;
	Rot.Roll += FMath::PerlinNoise1D(T * 7.f + 90.f) * CamShake * 1.5f;

	CamFov = CamMode == EM2Cam::TV ? Fov : FMath::FInterpTo(CamFov, Fov, Dt, 4.f);
	ViewCam->SetActorLocationAndRotation(Loc, Rot);
	ViewCam->GetCameraComponent()->SetFieldOfView(CamFov);

	// first person: show the interior, hide the car's outside; turn the wheel with the steering
	const bool bCockpit = CamMode == EM2Cam::Cockpit;
	for (UPrimitiveComponent* C : DashParts) if (C && C != ReverseScreen) C->SetVisibility(bCockpit);
	if (CabinLight && CabinLight->IsVisible() != bCockpit) CabinLight->SetVisibility(bCockpit);
	if (UCameraComponent* Cam = ViewCam ? ViewCam->GetCameraComponent() : nullptr)
	{
		// motion blur smears the cabin (it moves with the camera): off in first person, light elsewhere
		Cam->PostProcessSettings.bOverride_MotionBlurAmount = true;
		Cam->PostProcessSettings.MotionBlurAmount = bCockpit ? 0.f : 0.25f;
		// eye adaptation: from inside the dark cabin the histogram would brighten everything and blow out the road
		// through the windscreen. In first person it meters on the bright part of the frame (the view outside),
		// like a real eye looking at the road, so outside colours match the chase view and the cabin sits darker.
		FPostProcessSettings& PP = Cam->PostProcessSettings;
		PP.bOverride_AutoExposureLowPercent = PP.bOverride_AutoExposureHighPercent = PP.bOverride_AutoExposureBias = true;
		PP.AutoExposureLowPercent = bCockpit ? 62.f : 10.f;
		PP.AutoExposureHighPercent = bCockpit ? 97.f : 90.f;
		PP.AutoExposureBias = bCockpit ? 0.3f : 0.f;
	}
	{
		// every part of the player's car (body, chassis shell, glass, wheels) is hidden in first person — checked every
		// frame, since a respawn / reset shows them again. It keeps casting its shadow but must not bounce its
		// orange paint into the cabin.
		TInlineComponentArray<UPrimitiveComponent*> Parts(Player);
		for (UPrimitiveComponent* C : Parts)
		{
			if (!C || C->IsVisible() != bCockpit || DashParts.Contains(C)) continue;
			C->SetVisibility(!bCockpit, false);
			C->bCastHiddenShadow = true;
			C->SetAffectDynamicIndirectLighting(!bCockpit);
			C->SetAffectDistanceFieldLighting(!bCockpit);
		}
	}
	if (WheelPivot && Move && bCockpit)
	{
		static float WAng = 0.f;   // eased like the web cockpit, so the wheel never snaps
		WAng += (Move->GetSteeringInput() * 120.f - WAng) * FMath::Min(1.f, RealDt * 12.f);
		WheelPivot->SetRelativeRotation(FQuat(WheelAxis, FMath::DegreesToRadians(WAng)));
		UpdateArms();
	}

	if (MirrorCap)
	{
		const bool bShow = ShowMirror() || CamMode == EM2Cam::Cockpit;
		MirrorCap->bCaptureEveryFrame = bShow;
		if (CamMode == EM2Cam::Cockpit && SideCap[0] && SideCap[1])
			SideCap[(MirrorFrame++) & 1]->CaptureScene();   // each door mirror at half rate
		// reversing camera on the dash screen while in R
		const bool bRev = CamMode == EM2Cam::Cockpit && Move && Move->GetCurrentGear() < 0;
		if (ReverseScreen && ReverseScreen->IsVisible() != bRev) ReverseScreen->SetVisibility(bRev);
		if (bRev && ReverseCap) ReverseCap->CaptureScene();
		if (bShow)
		{
			FRotator MR = (CarT.GetRotation() * FRotator(-4, 180, 0).Quaternion()).Rotator();
			MR.Roll = 0;
			MirrorCap->SetWorldLocationAndRotation(CarT.TransformPosition(FVector(-40, 0, 150)), MR);
		}
	}
}

// ------------------------------------------------------------------------------------------------
// Fuel, pumps, tow
// ------------------------------------------------------------------------------------------------

void AM2Director::UpdateFuel(float Dt)
{
	const FM2RoadData& R = FM2RoadData::Get();
	if (Move) { Gear = Move->GetCurrentGear(); Rpm = Move->GetEngineRotationSpeed(); }

	const double Next = R.NextServiceAfter(PlayerS - FM2RoadData::ServiceHalfCm);
	NextPumpKm = Next >= 0 ? FM2RoadData::SToKm(Next) - FM2RoadData::SToKm(PlayerS) : -1;

	// stopped in a green bay?
	bAtPump = false;
	const double C = R.ServiceCentreAt(PlayerS);
	if (State == EM2RaceState::Racing && C >= 0 && FMath::Abs(PlayerSpeed) < 1.2f && FMath::Abs(PlayerX + 23.2) < 2.4)
		for (double dS : { -600.0, 0.0, 600.0 })
			if (FMath::Abs(PlayerS - (C + dS)) < 420) bAtPump = true;
	if (bAtPump && !bWasAtPump) Play2D(TEXT("beep"), 0.5f, 1.2f);
	bWasAtPump = bAtPump;

	if (State == EM2RaceState::Racing && bFuelOn && Move)
	{
		const float Thr = FMath::Max(0.f, Move->GetThrottleInput());
		const bool bNitroOn = bNitroHeld && Nitro > 0 && Thr > 0.1f;
		const float Rate = 0.012f + 0.07f * Thr * (0.35f + FMath::Abs(PlayerSpeed) / 50.f) + (bNitroOn ? 0.04f : 0.f);
		FuelL = FMath::Max(0.f, FuelL - Rate * Dt);
		if (!bLowFuelWarned && FuelL < FuelCapL * 0.16f)
		{
			bLowFuelWarned = true;
			Message(TEXT("LOW FUEL - stop at the next service area"), FLinearColor(1, 0.6f, 0.1f), 4.f, true);
			Play2D(TEXT("beep"), 0.8f, 0.8f);
		}
	}
	const bool bWasOut = bOutOfFuel;
	bOutOfFuel = bFuelOn && FuelL <= 0.01f;
	if (bOutOfFuel && !bWasOut && State == EM2RaceState::Racing)
		Message(TEXT("OUT OF FUEL - coast to a stop, then T for a tow"), FLinearColor(1, 0.3f, 0.2f), 5.f, true);
}

void AM2Director::OnPumpKey(int32 Item)
{
	auto Pay = [this](int32 Rs) { Wallet -= Rs; SaveProfile(); Play2D(TEXT("beep"), 0.5f, 1.5f); };
	switch (Item)
	{
	case 1: case 2:
	{
		const float Price = Item == 1 ? PetrolRs : HiOctaneRs;
		float Litres = FMath::Min(FuelCapL - FuelL, FMath::Max(0, Wallet) / Price);
		if (Litres < 0.1f) { Message(Wallet < Price ? TEXT("Not enough rupees") : TEXT("Tank already full"), FLinearColor(1, 0.6f, 0.3f)); return; }
		const int32 Rs = FMath::RoundToInt(Litres * Price);
		FuelL += Litres;
		bLowFuelWarned = FuelL < FuelCapL * 0.16f;
		if (Item == 2) Nitro = FMath::Min(1.f, Nitro + 0.25f);
		Pay(Rs);
		Message(FString::Printf(TEXT("%.1f L %s  -  Rs %d"), Litres, Item == 1 ? TEXT("petrol") : TEXT("Hi-Octane"), Rs), FLinearColor(0.5f, 1, 0.5f), 3.f);
		break;
	}
	case 3:
		if (Wallet < 150) { Message(TEXT("Not enough rupees")); return; }
		Nitro = 1.f; Pay(150);
		Message(TEXT("Doodh patti chai - nitro full  (Rs 150)"), FLinearColor(0.5f, 1, 0.5f), 3.f);
		break;
	case 4:
		if (Wallet < 100) { Message(TEXT("Not enough rupees")); return; }
		Score += 300; Pay(100);
		Message(TEXT("Samosa - +300 score  (Rs 100)"), FLinearColor(0.5f, 1, 0.5f), 3.f);
		break;
	case 5:
	{
		const int32 Rs = FMath::RoundToInt(Damage * 12000);
		if (Rs <= 0) { Message(TEXT("Car is fine")); return; }
		if (Wallet < Rs) { Message(TEXT("Not enough rupees for the workshop")); return; }
		Damage = 0; bDamageWarned = false; ApplyDamageToHandling(); Pay(Rs);
		Message(FString::Printf(TEXT("Workshop repair  -  Rs %d"), Rs), FLinearColor(0.5f, 1, 0.5f), 3.f);
		break;
	}
	default: break;
	}
}

void AM2Director::Tow()
{
	const double C = FM2RoadData::Get().NextServiceAfter(PlayerS);
	if (C < 0) return;
	const int32 Rs = Wallet >= 3500 ? 3500 : 0;
	Wallet -= Rs;
	SaveProfile();
	if (Road) Road->BuildAround(C);
	TeleportPlayer(C, -23.2);
	FuelL = FMath::Max(FuelL, 2.f);
	Message(Rs > 0 ? TEXT("Towed to the service area  -  Rs 3,500") : TEXT("Towed to the service area (free - you're broke)"), FLinearColor(1, 0.85f, 0.3f), 4.f, true);
}
