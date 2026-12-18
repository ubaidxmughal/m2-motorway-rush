// M-2 Motorway Rush - runs the race: traffic, stray dogs, Motorway Police, scoring.
#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "M2Car.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"
#include "M2Director.generated.h"

class AM2Road;
class AM2Animal;
class AWheeledVehiclePawn;
class UChaosWheeledVehicleMovementComponent;
class UAudioComponent;
class USoundBase;
class UPointLightComponent;

UENUM()
enum class EM2RaceState : uint8 { Menu, Countdown, Racing, Busted, Finished };

/** Camera views, cycled with C. */
UENUM()
enum class EM2Cam : uint8 { Chase, FarChase, Hood, Cockpit, Bumper, TV, Count };

/** Time of day / weather, picked in the menu (5) or the pause menu. */
UENUM()
enum class EM2Weather : uint8 { Day, Sunset, Night, Fog, Count };

/** Pause-menu rows. */
UENUM()
enum class EM2PauseItem : uint8 { Resume, Restart, Camera, Mirror, Volume, Mute, Weather, Fullscreen, QuitToMenu, ExitGame, Count };

struct FM2Route
{
	FString Name;
	double StartKm;
	double EndKm;
};

struct FM2Message
{
	FString Text;
	FLinearColor Color;
	float Time;
	float Duration;
	bool bBig;
};

struct FM2Offence
{
	FString What;
	int32 Rupees;
};

UCLASS()
class AM2Director : public AActor
{
	GENERATED_BODY()

public:
	AM2Director();

	virtual void BeginPlay() override;
	virtual void Tick(float DeltaSeconds) override;

	// ---- state read by the HUD ----
	EM2RaceState State = EM2RaceState::Menu;
	TArray<FM2Route> Routes;
	int32 RouteIndex = 0;
	int32 TrafficLevel = 1;           // 0 light, 1 normal, 2 heavy
	float Countdown = 0;
	float RaceTime = 0;
	double PlayerS = 0;
	double PlayerX = 0;
	float PlayerSpeed = 0;            // m/s
	int32 SpeedLimit = 120;
	float Score = 0;
	int32 Combo = 0;
	float ComboTimer = 0;
	int32 CloseCalls = 0;
	float Nitro = 0.5f;
	float Damage = 0;
	int32 Stars = 0;
	int32 Wallet = 60000;
	int32 FinesThisRace = 0;
	int32 Earned = 0;
	bool bCrashedThisRace = false;
	float BustTimer = 0;
	int32 BustFine = 0;
	TArray<FM2Offence> Offences;
	TArray<FM2Message> Messages;
	FString NextPlaceName;
	double NextPlaceKm = 0;
	bool bPullOverHint = false;
	bool bDogWarning = false;
	bool bRadarWarning = false;
	float CameraFlash = 0;

	// --- camera / view ---
	EM2Cam CamMode = EM2Cam::Chase;
	bool bMirrorOn = true;
	static const TCHAR* CamName(EM2Cam M);
	class UTextureRenderTarget2D* GetMirrorTexture() const { return MirrorRT; }
	/** left door mirror, drawn on screen in the cockpit (it is out of sight from the right-hand seat) */
	class UTextureRenderTarget2D* GetLeftMirror() const { return CamMode == EM2Cam::Cockpit ? SideRT[0].Get() : nullptr; }
	bool ShowScreenMirror() const { return ShowMirror() && CamMode != EM2Cam::Cockpit; }   // the cockpit has real mirrors
	bool ShowMirror() const { return bMirrorOn && MirrorRT && CamMode != EM2Cam::TV && (State != EM2RaceState::Menu || bTestMode); }   // [DrivingTest] mirror in the yard too

	// --- pause menu / options ---
	bool bPaused = false;
	int32 PauseIndex = 0;
	float MasterVolume = 1.f;
	bool bMuted = false;
	EM2Weather Weather = EM2Weather::Day;
	static const TCHAR* WeatherName(EM2Weather W);
	FString PauseItemText(EM2PauseItem Item) const;

	// --- fuel / service areas ---
	int32 FuelMode = 0;               // 0 auto (long routes), 1 on, 2 off
	bool bFuelOn = false;
	float FuelL = 40.f;
	float FuelCapL = 40.f;
	double NextPumpKm = -1;
	bool bAtPump = false;              // stopped in a green bay
	bool bOutOfFuel = false;
	int32 Gear = 0;
	float Rpm = 0;
	static const TCHAR* FuelModeName(int32 M);
	TArray<FString> ResultLines;

	double RouteStartS() const;
	double RouteEndS() const;

	void Message(const FString& Text, const FLinearColor& Color = FLinearColor::White, float Duration = 2.5f, bool bBig = false);

	// [DrivingTest] DLIMS test yard (M2DrivingTest.h). While bTestMode is on, traffic / police / fuel / scoring are
	// skipped and the HUD hands over to the yard.
	bool bTestMode = false;
	float TestCamLift = 0.f;          // extra chase-camera height in the yard (cm)
	UPROPERTY()
	TObjectPtr<class AM2DrivingTest> DrivingTest;
	void SetTestMode(bool bOn);
	AWheeledVehiclePawn* GetPlayerCar() const { return Player; }
	UChaosWheeledVehicleMovementComponent* GetPlayerMove() const { return Move; }

private:
	void OnDrivingTestKey();          // [DrivingTest] L on the title screen
	// setup
	void BindKeys();
	void FindPlayer();
	void SpawnPoliceFurniture();
	void StartRoute(int32 Index);
	void ClearWorld();
	void TeleportPlayer(double S, double X);

	// per-frame systems
	void UpdatePlayer(float Dt);
	void UpdateTraffic(float Dt);
	void SpawnTraffic(float Dt);
	void UpdateOncoming(float Dt);
	void UpdateDogs(float Dt);
	void UpdatePolice(float Dt);
	void UpdateChaser(float Dt);
	void UpdateScoring(float Dt);
	void UpdateAudio(float Dt);
	void FinishRace();

	// traffic helpers
	AM2Car* SpawnCar(EM2CarType Type, double S, double X, int32 Lane, bool bOncoming);
	EM2CarType PickType(int32 Lane, FRandomStream& Rng) const;
	float IdmAccel(const AM2Car* Car, double LeaderGapM, float LeaderV) const;
	void FindLeader(const AM2Car* Car, double LaneX, double& OutGapM, float& OutV, const AM2Car* Ignore = nullptr) const;
	AM2Car* FindFollower(const AM2Car* Car, double LaneX, double& OutGapM) const;
	double LaneX(int32 Lane) const { static const double L[3] = { -11.7, -8.1, -4.5 }; return L[FMath::Clamp(Lane, 0, 2)]; }

	// police helpers
	void AddOffence(const FString& What, int32 Rupees, int32 MinStars);
	void StartChase(AM2Car* Car);
	void SpawnChaser(bool bBehind);
	void Bust();
	void EndBust();
	void Escape();

	// hits
	UFUNCTION()
	void OnPlayerHit(UPrimitiveComponent* HitComp, AActor* OtherActor, UPrimitiveComponent* OtherComp, FVector NormalImpulse, const FHitResult& Hit);
	void Totalled(AM2Car* Other);

	// input
	void OnKey1();
	void OnKey2();
	void OnKey3();
	void OnKey4();
	void OnEnter();
	void OnTraffic();
	void OnHorn();
	void OnPullOver();
	void OnNitroDown();
	void OnNitroUp();

	// new controls (M2DirectorExtras.cpp)
	void BindExtraKeys();
	FVector CrashDeltaV(class AM2Car* Car, const FVector& PV, const FVector& CV) const;
	/** debris, glass and sparks thrown from a hit point; Strength ~ impact in m/s */
	void CrashFX(const FVector& At, const FVector& Normal, const FVector& BaseV, float Strength);
	void StartSlowMo(float RealSeconds, float Dilation);
	float SlowMoT = 0;
	FVector DentDir(class AM2Car* Car, const FVector& At) const;
	void UpdateCrashTest(float Dt);
	void ApplyDamageToHandling();
	bool bDamageWarned = false;
	float HitSettle = 0.f;
	bool bCrashTest = FParse::Param(FCommandLine::Get(), TEXT("crashtest"));
	float TestHitTime = -1.f, TestWait = 3.f;
	int32 TestHits = 0;
	double TestLaneX = 1e9; float TestStuck = 0.f;
	TWeakObjectPtr<class AM2Car> TestTarget;
	UPROPERTY() TArray<TObjectPtr<class UMaterialInstanceDynamic>> FxMats;
	void OnCamera();
	void OnMirror();
	void OnReset();
	void OnPause();
	void OnMute();
	void OnFullscreen();
	void OnWeatherKey();
	void OnFuelModeKey();
	void OnUp();
	void OnDown();
	void OnLeft();
	void OnRight();
	void OnGlanceL()  { GlanceInput = -1; }
	void OnGlanceR()  { GlanceInput = 1; }
	void OnGlanceUp() { GlanceInput = 0; }
	void OnLookBack()   { bLookBack = true; }
	void OnLookBackUp() { bLookBack = false; }
	void OnPumpKey(int32 Item);
	void PauseActivate(int32 Dir);
	void SetPaused(bool bOn);
	void ApplyVolume();
	void ApplyWeather();
	void SetupCamera();
	void UpdateCamera(float RealDt);
	void UpdateFuel(float Dt);
	void UpdateHeadlights();
	void OnPadA();
	void LoadOptions();
	void SaveOptions();
	void Tow();

	// audio
	USoundBase* Snd(const TCHAR* Name);
	void Play2D(const TCHAR* Name, float Volume = 1.f, float Pitch = 1.f);
	void PlayAt(const TCHAR* Name, const FVector& Where, float Volume = 1.f, float Pitch = 1.f);

	void LoadProfile();
	void SaveProfile();

	UPROPERTY()
	TObjectPtr<AM2Road> Road;

	UPROPERTY()
	TObjectPtr<AWheeledVehiclePawn> Player;

	UPROPERTY()
	TObjectPtr<UChaosWheeledVehicleMovementComponent> Move;

	UPROPERTY()
	TArray<TObjectPtr<AM2Car>> Cars;          // our carriageway, incl. police patrols and donkey carts

	UPROPERTY()
	TArray<TObjectPtr<AM2Car>> Oncoming;

	UPROPERTY()
	TArray<TObjectPtr<AM2Animal>> Dogs;

	UPROPERTY()
	TArray<TObjectPtr<AM2Car>> RadarCars;

	UPROPERTY()
	TObjectPtr<AM2Car> Chaser;

	UPROPERTY()
	TArray<TObjectPtr<UPointLightComponent>> CameraFlashes;

	UPROPERTY()
	TObjectPtr<UAudioComponent> EngineAudio;

	UPROPERTY()
	TObjectPtr<UAudioComponent> HornAudio;

	UPROPERTY()
	TMap<FName, TObjectPtr<USoundBase>> Sounds;

	TArray<double> CameraS;
	TArray<bool> CameraDone;
	TArray<double> RadarS;
	TArray<bool> RadarDone;

	FRandomStream Rng;
	double PrevPlayerS = 0;
	double NextSlotS[3] = { 0, 0, 0 };
	double NextOncomingS = 0;
	double NextCartS = 0;
	float BehindSpawnTimer = 0;
	float DogTimer = 20;
	float PatrolTimer = 40;
	float GraceTimer = 8;
	float SightLost = 0;
	float ChaseSeen = 0;
	float SlowTimer = 0;
	float IgnoreStopTimer = 0;
	float GhostTimer = 0;
	float TotalledTimer = 0;
	float SlowMoTimer = 0;
	float StoppedHonkTimer = 3;
	float BaseTorque = 0;
	bool bNitroHeld = false;
	bool bChaserRams = false;
	TMap<TWeakObjectPtr<AActor>, float> HitCooldown;

	UPROPERTY()
	TObjectPtr<class ACameraActor> ViewCam;

	UPROPERTY()
	TObjectPtr<class USceneCaptureComponent2D> MirrorCap;

	UPROPERTY()
	TObjectPtr<class UTextureRenderTarget2D> MirrorRT;
	// real mirrors in the cockpit: live views on the rear-view and both door-mirror glasses
	UPROPERTY() TObjectPtr<class USceneCaptureComponent2D> SideCap[2];
	UPROPERTY() TObjectPtr<class UTextureRenderTarget2D> SideRT[2];
	UPROPERTY() TArray<TObjectPtr<class UStaticMeshComponent>> MirrorGlass;
	int32 MirrorFrame = 0;
	UPROPERTY() TObjectPtr<class USceneCaptureComponent2D> ReverseCap;
	UPROPERTY() TObjectPtr<class UTextureRenderTarget2D> ReverseRT;
	UPROPERTY() TObjectPtr<class UStaticMeshComponent> ReverseScreen;
	UPROPERTY() TObjectPtr<class UStaticMeshComponent> CabinMesh;   // rhd_cabin (rear-view mirror glass, centre screen)
	UPROPERTY() TObjectPtr<class UStaticMeshComponent> ShellMesh;   // corolla_shell (door mirror glass)
	void BuildCockpitMirrors(const FVector& Eye, TFunctionRef<FVector(double, double, double)> P);

	UPROPERTY()
	TArray<TObjectPtr<class USpotLightComponent>> Headlights;
	UPROPERTY()
	TObjectPtr<class UPointLightComponent> CabinLight;   // daylight through the windows, filling the cockpit

	FVector CamPos = FVector::ZeroVector;
	float ChaseYaw = 0;
	float ChasePitch = 0;
	float LookYaw = 0;          // glance / look-around offset
	int32 GlanceInput = 0;
	bool bLookBack = false;
	float CamFov = 90;
	float CamShake = 0;
	float LastSpeedForShake = 0;
	FVector TVSpot = FVector::ZeroVector;
	double TVSpotS = -1e9;
	int32 FrameCount = 0;
	float ResetCooldown = 0;
	bool bLowFuelWarned = false;
	bool bWasAtPump = false;

	UPROPERTY()
	TArray<TObjectPtr<class UPrimitiveComponent>> DashParts;   // cockpit interior, wheel, bonnet: first person only

	UPROPERTY()
	TObjectPtr<USceneComponent> WheelPivot;

	FVector CockpitEye = FVector(-12, 38, 112);   // driver's eye in the car's frame (cm)
	FVector WheelAxis = FVector(-1, 0, 0.5);
	float CockpitBob = 0;
	void BuildCockpit();
	void BuildCockpitClay();
	void UpdateArms();

	UPROPERTY()
	TArray<TObjectPtr<class UStaticMeshComponent>> ArmParts;   // per side: upper arm, forearm
	FVector GripRel[2];          // hand grip points in the wheel pivot's frame
	FVector ShoulderPos[2];      // shoulders in the car frame (cm)
	UPROPERTY()
	TObjectPtr<class UPoseableMeshComponent> Driver;          // Epic's mannequin, arms posed onto the wheel
};
