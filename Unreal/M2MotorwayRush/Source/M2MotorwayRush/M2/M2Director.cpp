// M-2 Motorway Rush - runs the race: traffic, stray dogs, Motorway Police, scoring.
#include "M2Director.h"
#include "M2Road.h"
#include "M2Animal.h"
#include "M2DrivingTest.h"   // [DrivingTest]
#include "M2MotorwayRushPawn.h"
#include "WheeledVehiclePawn.h"
#include "ChaosWheeledVehicleMovementComponent.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/BoxComponent.h"
#include "Components/AudioComponent.h"
#include "Components/PointLightComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Camera/CameraComponent.h"
#include "Kismet/GameplayStatics.h"
#include "GameFramework/PlayerController.h"
#include "Sound/SoundBase.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"
#include "EngineUtils.h"
#include "Animation/AnimSequence.h"
#include "Engine/SkeletalMesh.h"
#include "Engine/StaticMesh.h"
#include "Misc/App.h"
#include "Components/InputComponent.h"
#include "Engine/StaticMeshActor.h"
#include "UnrealClient.h"
#include "Misc/CommandLine.h"
#include "Misc/Parse.h"

static const float PlayerHalfW = 0.95f;
static const float PlayerLen = 4.5f;
static const float Sight = 190.f;
static const float VMax[6] = { 0, 46, 52, 57, 61, 65 };
static const double CameraKm[] = { 21, 57, 90, 138, 162, 198, 216, 260, 292, 316 };
static const double RadarKm[] = { 45, 112, 175, 208.9, 268, 320 };
static const float Density[3] = { 0.2f, 0.33f, 0.5f };
static const TCHAR* TrafficNames[3] = { TEXT("Light"), TEXT("Normal"), TEXT("Heavy") };

AM2Director::AM2Director()
{
	PrimaryActorTick.bCanEverTick = true;
	PrimaryActorTick.TickGroup = TG_PostPhysics;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
	Routes = {
		{ TEXT("Sprint: Lahore -> Sheikhupura"), 0.0, 34.35 },
		{ TEXT("Lahore -> Bhera"), 0.0, 186.26 },
		{ TEXT("Salt Range: Lilla -> Balkasar"), 201.25, 252.52 },
		{ TEXT("Full M-2: Lahore -> Islamabad"), 0.0, 336.8 },
	};
}

double AM2Director::RouteStartS() const
{
	const double Km = Routes[RouteIndex].StartKm;
	return FM2RoadData::KmToS(Km < 0.1 ? 0.7 : Km);
}

double AM2Director::RouteEndS() const
{
	return FMath::Min(FM2RoadData::KmToS(Routes[RouteIndex].EndKm), FM2RoadData::Get().Length() - 3000.0);
}

void AM2Director::Message(const FString& Text, const FLinearColor& Color, float Duration, bool bBig)
{
	Messages.Add({ Text, Color, 0.f, Duration, bBig });
	if (Messages.Num() > 6) Messages.RemoveAt(0);
}

// ------------------------------------------------------------------------------------------------
// Setup
// ------------------------------------------------------------------------------------------------

void AM2Director::BeginPlay()
{
	Super::BeginPlay();
	Rng.Initialize(FPlatformTime::Cycles());
	for (TActorIterator<AM2Road> It(GetWorld()); It; ++It) { Road = *It; break; }
	LoadProfile();
	// load every model, animation and sound up front so nothing stalls mid-race
	for (const TCHAR* N : { TEXT("mehran"), TEXT("alto"), TEXT("corolla"), TEXT("civic"), TEXT("police"), TEXT("truck_paki"), TEXT("truck_bedford"), TEXT("mosque"), TEXT("mudhouse") })
		M2Load<UStaticMesh>(*FString::Printf(TEXT("/Game/M2/Models/%s/%s.%s"), N, N, N));
	M2Load<USkeletalMesh>(TEXT("/Game/M2/Models/dog/Object_7.Object_7"));
	for (const TCHAR* N : { TEXT("dogidle"), TEXT("dogwalk"), TEXT("dogbark"), TEXT("dogdead") })
		M2Load<UAnimSequence>(*FString::Printf(TEXT("/Game/M2/Models/dog/%s.%s"), N, N));
	M2Load<USkeletalMesh>(TEXT("/Game/Vehicles/SportsCar/SKM_SportsCar.SKM_SportsCar"));
	M2Load<USkeletalMesh>(TEXT("/Game/Vehicles/OffroadCar/SKM_Offroad.SKM_Offroad"));
	for (const TCHAR* N : { TEXT("bark"), TEXT("yelp"), TEXT("siren") })
		M2Load<USoundBase>(*FString::Printf(TEXT("/Game/M2/Audio/%s.%s"), N, N));
	FindPlayer();
	BindKeys();
	if (APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0)) PC->ConsoleCommand(TEXT("DisableAllScreenMessages"));
	SpawnPoliceFurniture();
	State = EM2RaceState::Menu;
	if (Move) Move->SetParked(true);
}

void AM2Director::FindPlayer()
{
	Player = Cast<AWheeledVehiclePawn>(UGameplayStatics::GetPlayerPawn(this, 0));
	if (!Player) return;
	Move = Cast<UChaosWheeledVehicleMovementComponent>(Player->GetVehicleMovementComponent());
	if (Move) BaseTorque = Move->EngineSetup.MaxTorque;
	Player->GetMesh()->SetNotifyRigidBodyCollision(true);
	Player->GetMesh()->OnComponentHit.AddUniqueDynamic(this, &AM2Director::OnPlayerHit);

	EngineAudio = NewObject<UAudioComponent>(Player);
	EngineAudio->SetupAttachment(Player->GetRootComponent());
	EngineAudio->bAutoActivate = false;
	EngineAudio->RegisterComponent();
	EngineAudio->SetSound(Snd(TEXT("engine")));
	EngineAudio->Play();

	HornAudio = NewObject<UAudioComponent>(Player);
	HornAudio->SetupAttachment(Player->GetRootComponent());
	HornAudio->bAutoActivate = false;
	HornAudio->RegisterComponent();
	HornAudio->SetSound(Snd(TEXT("horn")));
}

void AM2Director::BindKeys()
{
	APlayerController* PC = UGameplayStatics::GetPlayerController(this, 0);
	if (!PC) return;
	EnableInput(PC);
	if (!InputComponent) return;
	InputComponent->BindKey(EKeys::One, IE_Pressed, this, &AM2Director::OnKey1);
	InputComponent->BindKey(EKeys::Two, IE_Pressed, this, &AM2Director::OnKey2);
	InputComponent->BindKey(EKeys::Three, IE_Pressed, this, &AM2Director::OnKey3);
	InputComponent->BindKey(EKeys::Four, IE_Pressed, this, &AM2Director::OnKey4);
	InputComponent->BindKey(EKeys::Enter, IE_Pressed, this, &AM2Director::OnEnter);
	InputComponent->BindKey(EKeys::T, IE_Pressed, this, &AM2Director::OnTraffic);
	InputComponent->BindKey(EKeys::H, IE_Pressed, this, &AM2Director::OnHorn);
	InputComponent->BindKey(EKeys::P, IE_Pressed, this, &AM2Director::OnPullOver);
	InputComponent->BindKey(EKeys::N, IE_Pressed, this, &AM2Director::OnNitroDown);
	InputComponent->BindKey(EKeys::N, IE_Released, this, &AM2Director::OnNitroUp);
	InputComponent->BindKey(EKeys::LeftShift, IE_Pressed, this, &AM2Director::OnNitroDown);
	InputComponent->BindKey(EKeys::LeftShift, IE_Released, this, &AM2Director::OnNitroUp);
	InputComponent->BindKey(EKeys::Gamepad_FaceButton_Top, IE_Pressed, this, &AM2Director::OnNitroDown);
	InputComponent->BindKey(EKeys::Gamepad_FaceButton_Top, IE_Released, this, &AM2Director::OnNitroUp);
	InputComponent->BindKey(EKeys::Gamepad_Special_Right, IE_Pressed, this, &AM2Director::OnEnter);
	InputComponent->BindKey(EKeys::L, IE_Pressed, this, &AM2Director::OnDrivingTestKey);   // [DrivingTest]
	BindExtraKeys();
}

void AM2Director::SpawnPoliceFurniture()
{
	const FM2RoadData& R = FM2RoadData::Get();
	UMaterialInstanceDynamic* Grey = AM2Road::MakeColorMaterial(this, FLinearColor(0.3f, 0.3f, 0.32f), 0.4f, 0.8f);
	UMaterialInstanceDynamic* Yellow = AM2Road::MakeColorMaterial(this, FLinearColor(0.9f, 0.7f, 0.05f), 0.4f);
	for (double Km : CameraKm)
	{
		const double S = FM2RoadData::KmToS(Km);
		if (S > R.Length()) continue;
		CameraS.Add(S);
		CameraDone.Add(false);
		auto Part = [&](const FVector& Loc, const FVector& Scale, UMaterialInterface* M)
		{
			UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(this);
			C->SetStaticMesh(AM2Road::Cube());
			C->SetMaterial(0, M);
			C->SetupAttachment(RootComponent);
			C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
			C->RegisterComponent();
			C->SetWorldLocationAndRotation(Loc, FRotationMatrix::MakeFromX(R.Forward(S)).Rotator());
			C->SetWorldScale3D(Scale);
		};
		Part(R.Point(S, -19.2, 260), FVector(0.15, 0.15, 5.2), Grey);
		Part(R.Point(S, -18.6, 520), FVector(0.6, 0.45, 0.4), Yellow);
		UPointLightComponent* L = NewObject<UPointLightComponent>(this);
		L->SetupAttachment(RootComponent);
		L->RegisterComponent();
		L->SetWorldLocation(R.Point(S - 60, -18.4, 520));
		L->SetIntensity(0);
		L->SetAttenuationRadius(3500);
		L->SetCastShadows(false);
		CameraFlashes.Add(L);
	}
	for (double Km : RadarKm)
	{
		const double S = FM2RoadData::KmToS(Km);
		if (S > R.Length()) continue;
		RadarS.Add(S);
		RadarDone.Add(false);
	}
}

void AM2Director::ClearWorld()
{
	for (AM2Car* C : Cars) if (C) C->Destroy();
	for (AM2Car* C : Oncoming) if (C) C->Destroy();
	for (AM2Animal* D : Dogs) if (D) D->Destroy();
	for (AM2Car* C : RadarCars) if (C) C->Destroy();
	if (Chaser) Chaser->Destroy();
	Cars.Reset();
	Oncoming.Reset();
	Dogs.Reset();
	RadarCars.Reset();
	Chaser = nullptr;
}

void AM2Director::TeleportPlayer(double S, double X)
{
	if (!Player) return;
	const FTransform T = FM2RoadData::Get().Transform(S, X, 80);
	Player->GetMesh()->SetPhysicsLinearVelocity(FVector::ZeroVector);
	Player->GetMesh()->SetPhysicsAngularVelocityInDegrees(FVector::ZeroVector);
	Player->SetActorTransform(T, false, nullptr, ETeleportType::TeleportPhysics);
	PrevPlayerS = S;
	PlayerS = S;
	PlayerX = X;
}

void AM2Director::StartRoute(int32 Index)
{
	RouteIndex = FMath::Clamp(Index, 0, Routes.Num() - 1);
	ClearWorld();
	UGameplayStatics::SetGlobalTimeDilation(this, 1.f);
	const double S0 = RouteStartS();
	if (Road) Road->BuildAround(S0);
	TeleportPlayer(S0, -8.1);

	Score = 0; Combo = 0; ComboTimer = 0; CloseCalls = 0; Nitro = 0.5f; Damage = 0; Stars = 0; bDamageWarned = false; ApplyDamageToHandling();
	FinesThisRace = 0; bCrashedThisRace = false; RaceTime = 0; Offences.Reset(); Messages.Reset();
	GraceTimer = 8; DogTimer = Rng.FRandRange(12, 25); PatrolTimer = Rng.FRandRange(35, 70);
	SightLost = 0; ChaseSeen = 0; GhostTimer = 0; TotalledTimer = 0; SlowMoTimer = 0;
	if (Move) Move->SetMaxEngineTorque(BaseTorque);
	// fuel: auto = on for the long routes (Lahore-Bhera, full M-2)
	bFuelOn = FuelMode == 1 || (FuelMode == 0 && (RouteIndex == 1 || RouteIndex == 3));
	FuelL = FuelCapL * (RouteIndex == 3 ? 0.7f : 1.f);
	bLowFuelWarned = false; bOutOfFuel = false; bAtPump = false;
	TVSpotS = -1e9;
	for (int32 i = 0; i < CameraDone.Num(); ++i) CameraDone[i] = CameraS[i] < S0;
	for (int32 i = 0; i < RadarDone.Num(); ++i) RadarDone[i] = RadarS[i] < S0;

	// parked radar-post patrol cars
	for (int32 i = 0; i < RadarS.Num(); ++i)
	{
		if (RadarDone[i]) continue;
		AM2Car* C = SpawnCar(EM2CarType::Police, RadarS[i] + 2500, -15.6, 0, false);
		C->V = 0; C->VDesired = 0;
		C->ApplyRoadTransform(0);
		RadarCars.Add(C);
	}

	// pre-fill traffic
	for (int32 L = 0; L < 3; ++L) NextSlotS[L] = S0 - 30000;
	NextOncomingS = S0 - 30000;
	NextCartS = S0 + 8000;
	SpawnTraffic(0);
	// keep the start clear
	for (int32 i = Cars.Num() - 1; i >= 0; --i)
		if (FMath::Abs(Cars[i]->S - S0) < 2500) { Cars[i]->Destroy(); Cars.RemoveAt(i); }

	Countdown = 3.99f;
	State = EM2RaceState::Countdown;
	if (Move) Move->SetParked(true);
	Message(Routes[RouteIndex].Name, FLinearColor(1, 0.85f, 0.2f), 3.5f, true);
	Play2D(TEXT("beep"), 0.7f);
}

// ------------------------------------------------------------------------------------------------
// Input
// ------------------------------------------------------------------------------------------------

void AM2Director::OnKey1() { if (bPaused) return; if (State == EM2RaceState::Racing && bAtPump) { OnPumpKey(1); return; } if (State == EM2RaceState::Menu || State == EM2RaceState::Finished) RouteIndex = 0; }
void AM2Director::OnKey2() { if (bPaused) return; if (State == EM2RaceState::Racing && bAtPump) { OnPumpKey(2); return; } if (State == EM2RaceState::Menu || State == EM2RaceState::Finished) RouteIndex = 1; }
void AM2Director::OnKey3() { if (bPaused) return; if (State == EM2RaceState::Racing && bAtPump) { OnPumpKey(3); return; } if (State == EM2RaceState::Menu || State == EM2RaceState::Finished) RouteIndex = 2; }
void AM2Director::OnKey4() { if (bPaused) return; if (State == EM2RaceState::Racing && bAtPump) { OnPumpKey(4); return; } if (State == EM2RaceState::Menu || State == EM2RaceState::Finished) RouteIndex = 3; }
void AM2Director::OnTraffic()
{
	if (bPaused) return;
	if (State == EM2RaceState::Racing && bOutOfFuel && FMath::Abs(PlayerSpeed) < 1.5f) { Tow(); return; }
	if (State == EM2RaceState::Menu || State == EM2RaceState::Finished) { TrafficLevel = (TrafficLevel + 1) % 3; SaveOptions(); }
}

void AM2Director::OnEnter()
{
	if (bPaused) { PauseActivate(0); return; }
	if (!Player) FindPlayer();
	if (State == EM2RaceState::Menu) StartRoute(RouteIndex);
	else if (State == EM2RaceState::Finished) { State = EM2RaceState::Menu; }
	else if (State == EM2RaceState::Busted && BustTimer > 1.5f) EndBust();
}

void AM2Director::OnHorn()
{
	if (!HornAudio) return;
	HornAudio->Play();
	// traffic in front politely moves over to the slow lane
	for (AM2Car* C : Cars)
	{
		if (!C || C->bWreck || C->bIsPolice) continue;
		const double Ahead = (C->S - PlayerS) / 100.0;
		if (Ahead > 3 && Ahead < 70 && FMath::Abs(C->X - PlayerX) < 2.0 && C->LaneT >= 1.f && C->Lane > 0)
		{
			C->FromLane = C->Lane; C->Lane -= 1; C->LaneT = 0; C->LaneCooldown = 5; C->SetIndicator(-1);
		}
	}
}

void AM2Director::OnPullOver()
{
	if (State == EM2RaceState::Racing && Stars > 0 && bPullOverHint) Bust();
}

void AM2Director::OnNitroDown() { bNitroHeld = true; }
void AM2Director::OnNitroUp() { bNitroHeld = false; }

// [DrivingTest] ----------------------------------------------------------------------------------
void AM2Director::OnDrivingTestKey()
{
	if (bPaused || bTestMode || State != EM2RaceState::Menu) return;
	if (!Player) FindPlayer();
	if (!Player) return;
	if (!DrivingTest)
	{
		FActorSpawnParameters P;
		P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		DrivingTest = GetWorld()->SpawnActor<AM2DrivingTest>(AM2DrivingTest::StaticClass(), FTransform::Identity, P);
		if (!DrivingTest) return;
	}
	SetTestMode(true);
	DrivingTest->Open(this);
}

void AM2Director::SetTestMode(bool bOn)
{
	bTestMode = bOn;
	ClearWorld();
	Messages.Reset();
	bNitroHeld = false;
	SlowMoT = 0.f;
	UGameplayStatics::SetGlobalTimeDilation(this, 1.f);
	State = EM2RaceState::Menu;
	if (bOn)
	{
		if (CamMode == EM2Cam::TV) CamMode = EM2Cam::Chase;
		return;
	}
	TestCamLift = 0.f;
	// back to the motorway title screen, car parked at the start
	const double S0 = RouteStartS();
	if (Road) Road->BuildAround(S0);
	TeleportPlayer(S0, -8.1);
	if (Move) Move->SetParked(true);
}
// [DrivingTest] end ------------------------------------------------------------------------------

// ------------------------------------------------------------------------------------------------
// Tick
// ------------------------------------------------------------------------------------------------

void AM2Director::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	if (!Player) { FindPlayer(); if (!Player) return; }
	const float Dt = FMath::Min(DeltaSeconds, 0.05f);
	UpdateCamera(FApp::GetDeltaTime());
	if (SlowMoT > 0.f)
	{
		SlowMoT -= FApp::GetDeltaTime();
		if (SlowMoT <= 0.f || bPaused) { SlowMoT = 0.f; UGameplayStatics::SetGlobalTimeDilation(this, 1.f); }
	}
	if (bPaused) return;
	// [DrivingTest] the yard runs its own rules (AM2DrivingTest): no traffic, police, fuel or scoring while it is open
	if (bTestMode)
	{
		PlayerSpeed = Move ? Move->GetForwardSpeed() / 100.f : 0.f;
		if (Move) { Gear = Move->GetCurrentGear(); Rpm = Move->GetEngineRotationSpeed(); }
		for (int32 i = Messages.Num() - 1; i >= 0; --i)
		{
			Messages[i].Time += DeltaSeconds;
			if (Messages[i].Time > Messages[i].Duration) Messages.RemoveAt(i);
		}
		UpdateAudio(Dt);
		return;
	}
	if (bCrashTest && State == EM2RaceState::Racing) UpdateCrashTest(Dt);
	if (HitSettle > 0.f)
	{
		// box-shaped traffic bodies act like ramps; real cars ride over each other only in huge crashes
		HitSettle -= Dt;
		UPrimitiveComponent* PM = Player->GetMesh();
		FVector Vel = PM->GetPhysicsLinearVelocity();
		if (Vel.Z > 150.f) { Vel.Z = 150.f; PM->SetPhysicsLinearVelocity(Vel); }
		FVector Ang = PM->GetPhysicsAngularVelocityInDegrees();
		const FVector Up = PM->GetUpVector();
		const FVector Roll = Ang - Up * FVector::DotProduct(Ang, Up);   // pitch/roll part
		if (Roll.Size() > 60.f) PM->SetPhysicsAngularVelocityInDegrees(Ang - Roll * (1.f - 60.f / Roll.Size()));
	}
	UpdateFuel(Dt);

	for (int32 i = Messages.Num() - 1; i >= 0; --i)
	{
		Messages[i].Time += DeltaSeconds;
		if (Messages[i].Time > Messages[i].Duration) Messages.RemoveAt(i);
	}
	for (auto It = HitCooldown.CreateIterator(); It; ++It) { It.Value() -= Dt; if (It.Value() <= 0) It.RemoveCurrent(); }
	CameraFlash = FMath::Max(0.f, CameraFlash - Dt * 3.f);
	for (UPointLightComponent* L : CameraFlashes) if (L && L->Intensity > 0) L->SetIntensity(FMath::Max(0.f, L->Intensity - 4e6f * Dt));

	UpdatePlayer(Dt);
	UpdateAudio(Dt);

	switch (State)
	{
	case EM2RaceState::Menu:
		if (Move) Move->SetParked(true);
		break;
	case EM2RaceState::Countdown:
	{
		const int32 Before = FMath::FloorToInt(Countdown);
		Countdown -= Dt;
		const int32 After = FMath::FloorToInt(Countdown);
		if (After != Before && After >= 1) Play2D(TEXT("beep"), 0.6f);
		if (Countdown <= 0)
		{
			State = EM2RaceState::Racing;
			if (Move) Move->SetParked(false);
			Play2D(TEXT("beep"), 1.f, 1.6f);
			Message(TEXT("GO!"), FLinearColor(0.3f, 1, 0.3f), 1.5f, true);
		}
		UpdateTraffic(Dt);
		break;
	}
	case EM2RaceState::Racing:
		RaceTime += Dt;
		GraceTimer -= Dt;
		SpawnTraffic(Dt);
		UpdateTraffic(Dt);
		UpdateOncoming(Dt);
		UpdateDogs(Dt);
		UpdatePolice(Dt);
		UpdateScoring(Dt);
		if (PlayerS >= RouteEndS()) FinishRace();
		break;
	case EM2RaceState::Busted:
		BustTimer += Dt;
		if (Move) Move->SetParked(true);
		UpdateTraffic(Dt);
		UpdateOncoming(Dt);
		if (Chaser) Chaser->ApplyRoadTransform(Dt);
		if (BustTimer > 8.f) EndBust();
		break;
	case EM2RaceState::Finished:
		if (Move) Move->SetParked(PlayerSpeed < 2.f);
		UpdateTraffic(Dt);
		UpdateOncoming(Dt);
		break;
	}
}

void AM2Director::UpdatePlayer(float Dt)
{
	const FM2RoadData& R = FM2RoadData::Get();
	PrevPlayerS = PlayerS;
	R.Project(Player->GetActorLocation(), PlayerS, PlayerX, PlayerS > 0 ? PlayerS : -1.0);
	PlayerSpeed = Move ? Move->GetForwardSpeed() / 100.f : 0.f;
	SpeedLimit = R.SpeedLimitAt(PlayerS);

	// next place on the route
	NextPlaceName.Reset();
	const double Km = FM2RoadData::SToKm(PlayerS);
	for (const FM2Place& P : R.GetPlaces())
	{
		if (P.Km > Km + 0.05 && (P.Type == TEXT("ic") || P.Type == TEXT("services") || P.Type == TEXT("toll")))
		{
			NextPlaceName = P.Name;
			NextPlaceKm = P.Km - Km;
			break;
		}
	}

	// nitro: a real push on the chassis
	const bool bThrottle = Move && Move->GetThrottleInput() > 0.1f;
	if (State == EM2RaceState::Racing && bNitroHeld && Nitro > 0.f && bThrottle && PlayerSpeed > 5.f)
	{
		Nitro = FMath::Max(0.f, Nitro - 0.22f * Dt);
		UPrimitiveComponent* M = Player->GetMesh();
		M->AddForce(Player->GetActorForwardVector() * M->GetMass() * 650.f);
	}
	else
	{
		Nitro = FMath::Min(1.f, Nitro + 0.012f * Dt);
	}

	// damage hurts the engine; an empty tank kills it
	if (Move && BaseTorque > 0) Move->SetMaxEngineTorque(bOutOfFuel ? 0.f : BaseTorque * (1.f - 0.42f * Damage));

	// totalled -> respawn on the road
	if (TotalledTimer > 0)
	{
		TotalledTimer -= Dt;
		if (TotalledTimer <= 0)
		{
			TeleportPlayer(PlayerS, -8.1);
			GhostTimer = 2.5f;
			Damage = FMath::Max(Damage, 0.35f);
		}
	}
	if (SlowMoTimer > 0)
	{
		SlowMoTimer -= FApp::GetDeltaTime();
		if (SlowMoTimer <= 0) UGameplayStatics::SetGlobalTimeDilation(this, 1.f);
	}
	GhostTimer = FMath::Max(0.f, GhostTimer - Dt);

	// fell off the world / far off the road: put back
	if (FMath::Abs(PlayerX) > 60 && State == EM2RaceState::Racing) TeleportPlayer(PlayerS, -8.1);
}

// ------------------------------------------------------------------------------------------------
// Traffic
// ------------------------------------------------------------------------------------------------

EM2CarType AM2Director::PickType(int32 Lane, FRandomStream& R) const
{
	struct FW { EM2CarType T; int32 W; };
	static const TArray<FW> L0 = { {EM2CarType::Truck,22},{EM2CarType::Tanker,8},{EM2CarType::Mehran,14},{EM2CarType::Alto,8},{EM2CarType::Bolan,8},{EM2CarType::Hiace,8},{EM2CarType::Hilux,8},{EM2CarType::Coach,6},{EM2CarType::Corolla,6},{EM2CarType::Cultus,6},{EM2CarType::Tractor,4} };
	static const TArray<FW> L1 = { {EM2CarType::Corolla,18},{EM2CarType::City,12},{EM2CarType::Cultus,10},{EM2CarType::Alto,6},{EM2CarType::Mehran,6},{EM2CarType::Coach,10},{EM2CarType::Hiace,6},{EM2CarType::Hilux,6},{EM2CarType::Fortuner,8},{EM2CarType::Civic,8},{EM2CarType::Truck,6} };
	static const TArray<FW> L2 = { {EM2CarType::Civic,20},{EM2CarType::Corolla,18},{EM2CarType::Fortuner,14},{EM2CarType::LandCruiser,12},{EM2CarType::City,10},{EM2CarType::Cultus,6} };
	const TArray<FW>& Set = Lane <= 0 ? L0 : (Lane == 1 ? L1 : L2);
	int32 Total = 0;
	for (const FW& W : Set) Total += W.W;
	int32 Pick = R.RandRange(0, Total - 1);
	for (const FW& W : Set) { if (Pick < W.W) return W.T; Pick -= W.W; }
	return EM2CarType::Corolla;
}

AM2Car* AM2Director::SpawnCar(EM2CarType Type, double S, double X, int32 Lane, bool bOncoming)
{
	FActorSpawnParameters P;
	P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	AM2Car* C = GetWorld()->SpawnActor<AM2Car>(AM2Car::StaticClass(), FM2RoadData::Get().Transform(S, X, 100), P);
	if (!C) return nullptr;
	C->Setup(Type, Rng.RandRange(0, 1 << 30));
	const FM2CarSpec& Sp = AM2Car::Spec(Type);
	C->S = S; C->X = X; C->Lane = Lane; C->FromLane = Lane; C->LaneT = 1.f;
	C->bOncoming = bOncoming;
	float VD = Rng.FRandRange(Sp.VMin, Sp.VMax);
	// Salt Range: cars 80 km/h, heavy vehicles 40 km/h
	const double Km = FM2RoadData::SToKm(S);
	if (Km > 209.02 && Km < 218.76) VD = FMath::Min(VD, Sp.bBig ? 11.1f : 22.2f);
	C->VDesired = VD;
	C->V = bOncoming ? -VD : VD * 0.95f;
	C->Politeness = Rng.FRandRange(0.1f, 0.6f);
	C->NextDecision = Rng.FRandRange(0.f, 1.f);
	C->PlayerSide = (S > PlayerS) ? 1 : -1;
	C->ApplyRoadTransform(0);
	return C;
}

void AM2Director::SpawnTraffic(float Dt)
{
	const float Dens = Density[TrafficLevel];
	const double Ahead = PlayerS + 90000.0;   // 900 m
	for (int32 L = 0; L < 3; ++L)
	{
		NextSlotS[L] = FMath::Max(NextSlotS[L], PlayerS - 35000.0);
		while (NextSlotS[L] < Ahead)
		{
			const double S = NextSlotS[L];
			NextSlotS[L] += 4500.0;
			const float Cluster = 0.55f + FMath::Abs(FMath::Sin(S / 37000.0 + L)) * 0.9f;
			if (Rng.FRand() > Dens * Cluster) continue;
			if (FMath::Abs(S - PlayerS) < 4000 && State == EM2RaceState::Racing) continue;
			bool bFree = true;
			for (AM2Car* C : Cars) if (C && FMath::Abs(C->S - S) < 2200 && FMath::Abs(C->X - LaneX(L)) < 2.5) { bFree = false; break; }
			if (!bFree) continue;
			EM2CarType T = PickType(L, Rng);
			if (AM2Car* NewCar = SpawnCar(T, S, LaneX(L), L, false)) Cars.Add(NewCar);
		}
	}

	// faster cars arriving from behind when we are slow
	BehindSpawnTimer -= Dt;
	if (BehindSpawnTimer <= 0 && State == EM2RaceState::Racing)
	{
		BehindSpawnTimer = 1.f;
		const int32 L = Rng.RandRange(1, 2);
		const double S = PlayerS - 34000.0;
		bool bFree = true;
		for (AM2Car* C : Cars) if (C && C->S < PlayerS - 15000 && C->S > PlayerS - 36000 && FMath::Abs(C->X - LaneX(L)) < 2.5) { bFree = false; break; }
		if (bFree && PlayerSpeed < 30.f && Rng.FRand() < Dens * 0.5f)
		{
			if (AM2Car* C = SpawnCar(PickType(L, Rng), S, LaneX(L), L, false)) Cars.Add(C);
		}
	}

	// donkey carts and tangas on the hard shoulder
	while (NextCartS < Ahead)
	{
		const double S = NextCartS;
		NextCartS += 26000.0;
		if (Rng.FRand() < 0.18f && FMath::Abs(S - PlayerS) > 5000)
		{
			if (AM2Car* C = SpawnCar(EM2CarType::DonkeyCart, S, -15.0, -1, false)) { C->VDesired = 3.f; C->V = 3.f; Cars.Add(C); }
		}
	}
}

float AM2Director::IdmAccel(const AM2Car* Car, double Gap, float LeaderV) const
{
	const FM2CarSpec& Sp = AM2Car::Spec(Car->Type);
	const float V = FMath::Max(0.f, Car->V);
	const float V0 = FMath::Max(1.f, Car->VDesired);
	const float S0 = Sp.Length > 8 ? 3.5f : 2.5f;
	const float B = 2.2f;
	float Acc = Sp.Accel * (1.f - FMath::Pow(V / V0, 4.f));
	if (Gap < 1e5)
	{
		const float Dv = V - LeaderV;
		const float SStar = S0 + V * Sp.Headway + V * Dv / (2.f * FMath::Sqrt(Sp.Accel * B));
		Acc -= Sp.Accel * FMath::Square(FMath::Max(0.f, SStar) / FMath::Max(0.3f, (float)Gap));
	}
	return FMath::Clamp(Acc, -9.f, Sp.Accel);
}

void AM2Director::FindLeader(const AM2Car* Car, double LX, double& OutGap, float& OutV, const AM2Car* Ignore) const
{
	OutGap = 1e6; OutV = 0;
	const float HalfW = Car->Width() * 0.5f;
	auto Consider = [&](double S, double X, float W, float L, float V)
	{
		if (FMath::Abs(X - LX) > HalfW + W * 0.5f + 0.25f) return;
		const double Gap = (S - Car->S) / 100.0 - (L + Car->Length()) * 0.5;
		if (S > Car->S && Gap < OutGap) { OutGap = Gap; OutV = V; }
	};
	for (const AM2Car* O : Cars)
	{
		if (!O || O == Car || O == Ignore) continue;
		Consider(O->S, O->X, O->Width(), O->Length(), O->bWreck ? 0.f : O->V);
	}
	for (const AM2Car* O : RadarCars) if (O) Consider(O->S, O->X, O->Width(), O->Length(), 0.f);
	if (Chaser && Chaser != Car) Consider(Chaser->S, Chaser->X, Chaser->Width(), Chaser->Length(), Chaser->V);
	if (TotalledTimer <= 0) Consider(PlayerS, PlayerX, PlayerHalfW * 2.f, PlayerLen, PlayerSpeed);
	for (const AM2Animal* D : Dogs) if (D && D->IsOnRoad()) Consider(D->S, D->X, 1.2f, 0.9f, 0.f);
}

AM2Car* AM2Director::FindFollower(const AM2Car* Car, double LX, double& OutGap) const
{
	AM2Car* Best = nullptr;
	OutGap = 1e6;
	for (AM2Car* O : Cars)
	{
		if (!O || O == Car || O->bWreck) continue;
		if (FMath::Abs(O->X - LX) > 2.0) continue;
		const double Gap = (Car->S - O->S) / 100.0 - (O->Length() + Car->Length()) * 0.5;
		if (O->S < Car->S && Gap < OutGap) { OutGap = Gap; Best = O; }
	}
	return Best;
}

void AM2Director::UpdateTraffic(float Dt)
{
	const FM2RoadData& R = FM2RoadData::Get();
	for (int32 i = Cars.Num() - 1; i >= 0; --i)
	{
		AM2Car* C = Cars[i];
		if (!C) { Cars.RemoveAt(i); continue; }
		const double Rel = (C->S - PlayerS) / 100.0;
		if (C->bWreck)
		{
			C->WreckTime += Dt;
			double WS, WX;
			R.Project(C->GetActorLocation(), WS, WX, C->S);
			C->S = WS; C->X = WX;
			if (C->WreckTime > 55.f || Rel < -450) { C->Destroy(); Cars.RemoveAt(i); }
			continue;
		}
		if (Rel < -420 || Rel > 1150) { C->Destroy(); Cars.RemoveAt(i); continue; }

		if (C->Type == EM2CarType::DonkeyCart)
		{
			C->S += C->V * 100.0 * Dt;
			C->ApplyRoadTransform(Dt);
			continue;
		}

		// lane decision (MOBIL), once per second
		C->LaneCooldown -= Dt;
		C->NextDecision -= Dt;
		const double CurX = LaneX(C->Lane);
		double Gap; float LV;
		FindLeader(C, CurX, Gap, LV);
		float Acc = IdmAccel(C, Gap, LV);
		if (C->NextDecision <= 0 && C->LaneT >= 1.f && C->LaneCooldown <= 0)
		{
			C->NextDecision = 1.f;
			const int32 MaxLane = AM2Car::Spec(C->Type).MaxLane;
			int32 Best = -1; float BestGain = 0.3f;
			for (int32 D : { -1, 1 })
			{
				const int32 T = C->Lane + D;
				if (T < 0 || T > MaxLane) continue;
				double TG; float TV;
				FindLeader(C, LaneX(T), TG, TV);
				const float NewAcc = IdmAccel(C, TG, TV);
				double FG;
				AM2Car* F = FindFollower(C, LaneX(T), FG);
				if (FG < 3.0 + 0.35 * C->V) continue;   // no room
				float FollowerLoss = 0;
				if (F)
				{
					double FOldGap; float FOldV;
					FindLeader(F, LaneX(T), FOldGap, FOldV);
					const float FNew = IdmAccel(F, FG, C->V);
					if (FNew < -3.f) continue;   // unsafe for the car behind
					FollowerLoss = IdmAccel(F, FOldGap, FOldV) - FNew;
				}
				// player directly beside in the target lane? never cut in on top of us
				if (FMath::Abs(PlayerX - LaneX(T)) < 2.2 && FMath::Abs((PlayerS - C->S) / 100.0) < 12) continue;
				const float Bias = D < 0 ? 0.25f : -0.25f;   // keep left
				const float Gain = NewAcc - Acc - C->Politeness * FollowerLoss + Bias;
				if (Gain > BestGain) { BestGain = Gain; Best = T; }
			}
			if (Best >= 0)
			{
				C->FromLane = C->Lane;
				C->Lane = Best;
				C->LaneT = 0;
				C->LaneCooldown = 4.f;
				C->SetIndicator(Best < C->FromLane ? -1 : 1);
			}
		}
		if (C->LaneT < 1.f)
		{
			C->LaneT = FMath::Min(1.f, C->LaneT + Dt / 3.f);
			const float E = FMath::SmoothStep(0.f, 1.f, C->LaneT);
			C->X = FMath::Lerp(LaneX(C->FromLane), LaneX(C->Lane), E);
			// also respect the leader in the target lane while changing
			double TG; float TV;
			FindLeader(C, LaneX(C->Lane), TG, TV);
			Acc = FMath::Min(Acc, IdmAccel(C, TG, TV));
			if (C->LaneT >= 1.f) C->SetIndicator(0);
		}
		else
		{
			C->X = FMath::FInterpTo(C->X, LaneX(C->Lane), Dt, 2.f);
		}

		C->Accel = Acc;
		C->V = FMath::Max(0.f, C->V + Acc * Dt);
		C->S += C->V * 100.0 * Dt;
		C->SetBraking(Acc < -0.9f || C->V < 0.5f);
		C->ApplyRoadTransform(Dt);

		// horns: someone closing on us from behind, or queued behind us while we're stopped
		C->HornCooldown -= Dt;
		if (State == EM2RaceState::Racing && C->HornCooldown <= 0 && FMath::Abs(C->X - PlayerX) < 1.7)
		{
			const double Behind = (PlayerS - C->S) / 100.0;
			const bool bClosing = Behind > 0 && Behind < 20 && (C->V - PlayerSpeed) > 4.f;
			const bool bQueued = Behind > 0 && Behind < 14 && PlayerSpeed < 4.f;
			if (bClosing || bQueued)
			{
				PlayAt(AM2Car::Spec(C->Type).bBig ? TEXT("truckhorn") : TEXT("horn"), C->GetActorLocation(), 1.f, Rng.FRandRange(0.9f, 1.1f));
				C->HornCooldown = bQueued ? Rng.FRandRange(2.5f, 6.f) : 8.f;
			}
		}
	}
	for (AM2Car* C : RadarCars) if (C && C != Chaser) C->ApplyRoadTransform(Dt);
}

void AM2Director::UpdateOncoming(float Dt)
{
	const float Dens = Density[TrafficLevel];
	while (NextOncomingS < PlayerS + 110000.0)
	{
		const double S = NextOncomingS;
		NextOncomingS += 3200.0;
		if (S < PlayerS + 20000 && State == EM2RaceState::Racing) continue;
		if (Rng.FRand() > Dens * 0.9f) continue;
		const int32 L = Rng.RandRange(0, 2);
		if (AM2Car* C = SpawnCar(PickType(L, Rng), S, -LaneX(L), L, true)) Oncoming.Add(C);
	}
	for (int32 i = Oncoming.Num() - 1; i >= 0; --i)
	{
		AM2Car* C = Oncoming[i];
		if (!C) { Oncoming.RemoveAt(i); continue; }
		if (!C->bWreck)
		{
			C->S += C->V * 100.0 * Dt;
			C->ApplyRoadTransform(Dt);
		}
		if ((C->S - PlayerS) / 100.0 < -350) { C->Destroy(); Oncoming.RemoveAt(i); }
	}
}

// ------------------------------------------------------------------------------------------------
// Stray dogs
// ------------------------------------------------------------------------------------------------

void AM2Director::UpdateDogs(float Dt)
{
	DogTimer -= Dt;
	if (DogTimer <= 0 && PlayerSpeed > 12.f)
	{
		DogTimer = Rng.FRandRange(18.f, 45.f);
		const double S = PlayerS + Rng.FRandRange(200.f, 280.f) * 100.0;
		if (S < RouteEndS())
		{
			FActorSpawnParameters P;
			P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
			if (AM2Animal* D = GetWorld()->SpawnActor<AM2Animal>(AM2Animal::StaticClass(), FM2RoadData::Get().Transform(S, -21, 50), P))
			{
				D->Setup(Rng.RandRange(0, 1 << 30), S, Rng.FRand() < 0.6f);
				Dogs.Add(D);
				// sometimes a second one follows the first
				if (Rng.FRand() < 0.25f)
				{
					if (AM2Animal* D2 = GetWorld()->SpawnActor<AM2Animal>(AM2Animal::StaticClass(), FM2RoadData::Get().Transform(S + 400, -21, 50), P))
					{
						D2->Setup(Rng.RandRange(0, 1 << 30), S + 400, D->X < 0);
						Dogs.Add(D2);
					}
				}
			}
		}
	}

	bDogWarning = false;
	for (int32 i = Dogs.Num() - 1; i >= 0; --i)
	{
		AM2Animal* D = Dogs[i];
		if (!D) { Dogs.RemoveAt(i); continue; }
		const double Ahead = (D->S - PlayerS) / 100.0;
		if (D->State == EM2DogState::Done || Ahead < -150 || Ahead > 600) { D->Destroy(); Dogs.RemoveAt(i); continue; }
		if (D->IsOnRoad() && Ahead > 10 && Ahead < 140)
		{
			bDogWarning = true;
			if (!D->bWarned) { D->bWarned = true; Message(TEXT("STRAY DOG ON THE ROAD!"), FLinearColor(1, 0.6f, 0.1f), 2.5f); }
		}
		// hit test in road space (the dog never blocks the car physically)
		if (!D->bWasHit && FMath::Abs(Ahead) < PlayerLen * 0.5 + 0.45 && FMath::Abs(D->X - PlayerX) < PlayerHalfW + 0.25 && FMath::Abs(PlayerSpeed) > 2.f)
		{
			D->Hit(Player->GetMesh()->GetPhysicsLinearVelocity());
			UPrimitiveComponent* M = Player->GetMesh();
			M->SetPhysicsLinearVelocity(M->GetPhysicsLinearVelocity() * 0.82f);
			Combo = 0;
			Score = FMath::Max(0.f, Score - 150.f);
			Damage = FMath::Min(1.f, Damage + 0.03f);
			Play2D(TEXT("thud"), 0.8f);
			Message(TEXT("You hit a dog! It limps away..."), FLinearColor(1, 0.4f, 0.3f), 3.f);
		}
	}
}

// ------------------------------------------------------------------------------------------------
// Motorway Police
// ------------------------------------------------------------------------------------------------

void AM2Director::AddOffence(const FString& What, int32 Rupees, int32 MinStars)
{
	Offences.Add({ What, Rupees });
	const int32 Old = Stars;
	Stars = FMath::Clamp(FMath::Max(Stars, MinStars), 0, 5);
	if (Stars > Old) Message(FString::Printf(TEXT("WANTED: %s"), *What), FLinearColor(1, 0.25f, 0.25f), 3.f, true);
	if (Stars > 0 && !Chaser) SpawnChaser(true);
}

void AM2Director::StartChase(AM2Car* Car)
{
	if (!Car) return;
	Cars.Remove(Car);
	RadarCars.Remove(Car);
	if (Chaser && Chaser != Car) { Chaser->SetBeacons(false); Chaser->SetSiren(false, 0); }
	Chaser = Car;
	Chaser->SetBeacons(true);
	Chaser->SetIndicator(0);
	SightLost = 0;
	ChaseSeen = 0;
	IgnoreStopTimer = 0;
	Play2D(TEXT("radio"), 0.6f);
}

void AM2Director::SpawnChaser(bool bBehind)
{
	const double S = bBehind ? PlayerS - Rng.FRandRange(90.f, 140.f) * 100.0 : PlayerS + 26000.0;
	if (AM2Car* C = SpawnCar(EM2CarType::Police, S, -8.1, 1, false))
	{
		C->V = bBehind ? PlayerSpeed + 5.f : PlayerSpeed * 0.6f;
		StartChase(C);
	}
}

void AM2Director::UpdatePolice(float Dt)
{
	const FM2RoadData& R = FM2RoadData::Get();
	const float Kmh = PlayerSpeed * 3.6f;
	const float Over = Kmh - SpeedLimit;
	bRadarWarning = false;

	if (GraceTimer <= 0)
	{
		// fixed speed cameras: e-challan + flash
		for (int32 i = 0; i < CameraS.Num(); ++i)
		{
			if (CameraDone[i]) continue;
			if (PrevPlayerS < CameraS[i] && PlayerS >= CameraS[i])
			{
				CameraDone[i] = true;
				if (Over > 10)
				{
					const int32 Fine = Over > 40 ? 5000 : (Over > 20 ? 2500 : 1500);
					Wallet = FMath::Max(0, Wallet - Fine);
					FinesThisRace += Fine;
					CameraFlash = 1.f;
					if (CameraFlashes.IsValidIndex(i)) CameraFlashes[i]->SetIntensity(4e6f);
					Play2D(TEXT("camera"), 0.9f);
					Message(FString::Printf(TEXT("SPEED CAMERA  %d km/h in a %d zone  -  e-challan Rs %d"), FMath::RoundToInt(Kmh), SpeedLimit, Fine), FLinearColor(1, 1, 1), 4.f);
				}
			}
		}

		// radar posts: the parked patrol car gives chase
		for (int32 i = 0; i < RadarS.Num(); ++i)
		{
			if (RadarDone[i]) continue;
			const double Before = (RadarS[i] - PlayerS) / 100.0;
			if (Before > 0 && Before < 650 && Over > 5) bRadarWarning = true;
			if (PrevPlayerS < RadarS[i] && PlayerS >= RadarS[i])
			{
				RadarDone[i] = true;
				if (Over > 12 && Stars == 0)
				{
					AM2Car* Post = nullptr;
					for (AM2Car* C : RadarCars) if (C && FMath::Abs(C->S - RadarS[i]) < 5000) { Post = C; break; }
					AddOffence(FString::Printf(TEXT("Radar: %d km/h in a %d zone"), FMath::RoundToInt(Kmh), SpeedLimit), Over > 40 ? 5000 : (Over > 20 ? 2500 : 1500), Over > 45 ? 2 : 1);
					if (Post) { Post->V = PlayerSpeed * 0.5f; StartChase(Post); }
				}
			}
		}

		// roaming patrols drive with traffic and notice speeders
		PatrolTimer -= Dt;
		if (PatrolTimer <= 0 && !Chaser)
		{
			PatrolTimer = Rng.FRandRange(35.f, 70.f);
			const int32 L = Rng.RandRange(0, 1);
			if (AM2Car* C = SpawnCar(EM2CarType::Police, PlayerS + Rng.FRandRange(380.f, 520.f) * 100.0, LaneX(L), L, false))
			{
				C->VDesired = Rng.FRandRange(26.f, 29.f);
				C->V = C->VDesired;
				Cars.Add(C);
			}
		}
		if (Stars == 0)
		{
			for (AM2Car* C : Cars)
			{
				if (!C || !C->bIsPolice || C->bWreck) continue;
				const double D = (C->S - PlayerS) / 100.0;
				if (FMath::Abs(D) < Sight * 0.5f && FMath::Abs(C->X - PlayerX) < 14 && Over > 20)
				{
					AddOffence(FString::Printf(TEXT("Overspeeding past a patrol: %d km/h"), FMath::RoundToInt(Kmh)), 2500 + 60 * FMath::RoundToInt(Over - 20), Over > 55 ? 2 : 1);
					StartChase(C);
					break;
				}
			}
		}
	}

	for (AM2Car* C : RadarCars) if (C) C->SetBeacons(false);
	UpdateChaser(Dt);
}

void AM2Director::UpdateChaser(float Dt)
{
	bPullOverHint = false;
	if (!Chaser) return;
	AM2Car* C = Chaser;
	const double Rel = (C->S - PlayerS) / 100.0;   // + = police ahead of us

	if (Stars == 0)
	{
		// chase over: drive off and disappear
		C->SetSiren(false, 0);
		C->SetBeacons(false);
		C->V = FMath::Max(0.f, C->V - 4.f * Dt);
		C->S += C->V * 100.0 * Dt;
		C->ApplyRoadTransform(Dt);
		if (FMath::Abs(Rel) > 400 || C->V < 0.5f) { C->Destroy(); Chaser = nullptr; }
		return;
	}
	if (C->bWreck)
	{
		C->SetSiren(false, 0);
		C->WreckTime += Dt;
		if (C->WreckTime > 3.f) { C->SetLifeSpan(30.f); Chaser = nullptr; SpawnChaser(true); }
		return;
	}

	// role: tail behind us; at 3+ stars come alongside and ram
	bChaserRams = Stars >= 3;
	double TargetRel = -(6.5 + 8.0 * FMath::Clamp(3 - Stars, 0, 2));
	double TargetX = PlayerX + 1.7;
	if (bChaserRams)
	{
		TargetRel = 0.0;
		TargetX = PlayerX + (PlayerX < -9 ? 1.9 : -1.9);
		if (FMath::Abs(Rel) < 4) TargetX = PlayerX + (PlayerX < -9 ? 1.2 : -1.2);   // contact
	}
	const float MaxV = VMax[FMath::Clamp(Stars, 0, 5)] + 2.f;
	float WantV = PlayerSpeed + FMath::Clamp((float)(TargetRel - Rel) * 0.8f, -15.f, 15.f);
	WantV = FMath::Clamp(WantV, 0.f, MaxV);

	// avoid traffic: slow or change lateral line around cars ahead
	for (AM2Car* O : Cars)
	{
		if (!O) continue;
		const double Ahead = (O->S - C->S) / 100.0;
		if (Ahead > 0 && Ahead < 40 && FMath::Abs(O->X - C->X) < 2.3)
		{
			const double Left = O->X - 3.4, Right = O->X + 3.4;
			TargetX = (Right < -2.4 && FMath::Abs(Right - PlayerX) < FMath::Abs(Left - PlayerX)) || Left < -17 ? Right : Left;
			if (Ahead < 15) WantV = FMath::Min(WantV, O->V);
		}
	}
	const float Acc = FMath::Clamp((WantV - C->V) * 2.f, -15.f, 10.f);
	C->V = FMath::Max(0.f, C->V + Acc * Dt);
	C->S += C->V * 100.0 * Dt;
	const double Lat = FMath::Clamp(TargetX - C->X, -5.5 * Dt, 5.5 * Dt);
	C->X = FMath::Clamp(C->X + Lat, -17.0, -2.2);
	C->ApplyRoadTransform(Dt);

	// siren loudness with distance
	const float Dist = FMath::Abs(Rel);
	C->SetSiren(true, FMath::Clamp(1.f - Dist / 420.f, 0.f, 1.f));

	// sight, escape, escalation
	if (Dist > Sight) SightLost += Dt; else { SightLost = 0; ChaseSeen += Dt; }
	if (SightLost > 8.f + 1.5f * Stars) { Escape(); return; }
	if (ChaseSeen > 28.f && Stars < 3) { ChaseSeen = 0; AddOffence(TEXT("Evading the Motorway Police"), 4000, Stars + 1); }

	// pull over
	bPullOverHint = Rel > -45 && Rel < 6;
	if (bPullOverHint && PlayerSpeed > 22.f) { IgnoreStopTimer += Dt; if (IgnoreStopTimer > 7.f) { IgnoreStopTimer = 0; AddOffence(TEXT("Ignoring the signal to stop"), 3000, FMath::Min(5, Stars + 1)); } }
	if (bPullOverHint && FMath::Abs(PlayerSpeed) < 1.5f) { SlowTimer += Dt; if (SlowTimer > 1.f) Bust(); }
	else SlowTimer = 0;
	if (TotalledTimer > 0 && TotalledTimer < 3.1f) Bust();
}

void AM2Director::Bust()
{
	if (State != EM2RaceState::Racing) return;
	State = EM2RaceState::Busted;
	BustTimer = 0;
	int32 Sum = 0;
	for (const FM2Offence& O : Offences) Sum += O.Rupees;
	if (Sum == 0) Sum = 3000;
	BustFine = FMath::RoundToInt((Sum + Stars * 1500) / 50.f) * 50;
	const int32 Paid = FMath::Min(Wallet, BustFine);
	Wallet -= Paid;
	FinesThisRace += Paid;
	if (Chaser)
	{
		Chaser->SetSiren(false, 0);
		// officer's car parks behind us on the shoulder
		Chaser->S = PlayerS - 900;
		Chaser->X = FMath::Clamp(PlayerX, -16.0, -3.0);
		Chaser->V = 0;
	}
	if (Move) Move->SetParked(true);
	Play2D(TEXT("radio"), 0.8f);
}

void AM2Director::EndBust()
{
	Stars = 0;
	Offences.Reset();
	State = EM2RaceState::Racing;
	if (Move) Move->SetParked(false);
	if (Chaser) { Chaser->SetBeacons(false); Chaser->V = 0; }
	GraceTimer = 6;
	Message(TEXT("Drive safely. Fine paid."), FLinearColor(0.6f, 1, 0.6f), 3.f);
}

void AM2Director::Escape()
{
	Stars = 0;
	Offences.Reset();
	Message(TEXT("ESCAPED THE POLICE!"), FLinearColor(0.3f, 1, 0.5f), 3.5f, true);
	Score += 2500;
	SightLost = 0;
}

// ------------------------------------------------------------------------------------------------
// Collisions, scoring
// ------------------------------------------------------------------------------------------------

void AM2Director::Totalled(AM2Car* Other)
{
	if (TotalledTimer > 0) return;
	TotalledTimer = 4.f;
	bCrashedThisRace = true;
	Combo = 0;
	Damage = FMath::Min(1.f, Damage + 0.35f);
	SlowMoTimer = 1.2f;
	UGameplayStatics::SetGlobalTimeDilation(this, 0.35f);
	Play2D(TEXT("crash"), 1.f, 0.85f);
	Message(TEXT("TOTALLED!"), FLinearColor(1, 0.2f, 0.1f), 3.f, true);
	// the player's chassis tumbles for real
	UPrimitiveComponent* M = Player->GetMesh();
	M->AddAngularImpulseInDegrees(FVector(FMath::FRandRange(-1.f, 1.f), FMath::FRandRange(-1.f, 1.f), FMath::FRandRange(-0.4f, 0.4f)) * M->GetMass() * 220.f);
	M->AddImpulse(FVector(0, 0, 1) * M->GetMass() * 450.f);
}

// momentum exchange (cm/s) for the traffic car: relative velocity scaled by the mass ratio, slightly bouncy
FVector AM2Director::CrashDeltaV(AM2Car* Car, const FVector& PV, const FVector& CV) const
{
	const float Mp = Player->GetMesh()->GetMass(), Mo = AM2Car::Spec(Car->Type).bBig ? 9000.f : 1250.f;
	return (PV - CV) * (Mp * 1.25f / (Mp + Mo));
}

// metal is pushed from the impact toward the car's middle (kept mostly level)
// Forza "simulation" style: a battered car loses power (engine) and some top speed
void AM2Director::ApplyDamageToHandling()
{
	// power loss itself is applied every frame from Damage (see the fuel/torque update)
	if (Damage > 0.6f && !bDamageWarned) { bDamageWarned = true; Message(TEXT("ENGINE DAMAGED"), FLinearColor(1, 0.5f, 0.1f), 2.f); }
}

FVector AM2Director::DentDir(AM2Car* Car, const FVector& At) const
{
	FVector D = Car->GetActorLocation() - At; D.Z *= 0.25f;
	return D.GetSafeNormal();
}

// -crashtest: holds the throttle and parks a traffic car in your lane ahead, then saves shots of each crash
void AM2Director::UpdateCrashTest(float Dt)
{
	if (!Move) return;
	Move->SetThrottleInput(1.f);
	Move->SetBrakeInput(0.f);
	// keep to the starting lane: aim at a point 25 m down the road
	if (TestLaneX > 1e8) TestLaneX = PlayerX;
	if (AM2MotorwayRushPawn* Pw = Cast<AM2MotorwayRushPawn>(Player))
	{
		const FVector Aim = Player->GetActorTransform().InverseTransformPosition(FM2RoadData::Get().Point(PlayerS + 2500, TestLaneX, 0));
		Pw->SteerTarget = FMath::Clamp(FMath::Atan2(Aim.Y, Aim.X) * 3.f, -1.f, 1.f);
	}
	// stuck (barrier, spun out): put the car back in its lane
	TestStuck = (FMath::Abs(PlayerSpeed) < 4.f && TestHitTime < 0.f) ? TestStuck + Dt : 0.f;
	if (TestStuck > 3.f) { TestStuck = 0.f; TeleportPlayer(PlayerS + 500, TestLaneX); }
	if (TestHitTime >= 0.f)
	{
		const float Prev = TestHitTime;
		TestHitTime += FApp::GetDeltaTime();
		for (float At : { 0.05f, 0.3f, 0.8f, 1.6f, 3.0f })
			if (Prev < At && TestHitTime >= At)
				FScreenshotRequest::RequestScreenshot(FPaths::ProjectSavedDir() / FString::Printf(TEXT("CrashShots/hit%d_%.2f.png"), TestHits, At), false, false);
		if (TestHitTime > 3.2f) { TestHitTime = -1.f; ++TestHits; TestTarget = nullptr; TestWait = 2.f; }
		return;
	}
	TestWait -= Dt;
	if (!TestTarget.IsValid() && TestWait <= 0.f && PlayerSpeed > 20.f)
	{
		AM2Car* Best = nullptr;
		for (AM2Car* C : Cars)
			if (C && !C->bWreck && !C->bOncoming && !C->bIsPolice && C->S > PlayerS + 6000 && C->S < PlayerS + 20000 && (!Best || C->S < Best->S)) Best = C;
		TestTarget = Best;
	}
	if (AM2Car* T = TestTarget.Get())
	{
		if (T->bWreck) { TestTarget = nullptr; return; }
		T->X = PlayerX + ((TestHits % 2) ? 0.9 : 0.0);   // alternate: straight rear-end, then offset corner hit
		T->V = FMath::Min(T->V, PlayerSpeed * 0.35f);
	}
}

void AM2Director::StartSlowMo(float RealSeconds, float Dilation)
{
	SlowMoT = RealSeconds;
	UGameplayStatics::SetGlobalTimeDilation(this, Dilation);
}

void AM2Director::CrashFX(const FVector& At, const FVector& Normal, const FVector& BaseV, float Strength)
{
	if (FxMats.Num() == 0)
	{
		FxMats.Add(AM2Road::MakeColorMaterial(this, FLinearColor(0.02f, 0.02f, 0.022f), 0.5f));            // bumper plastic
		FxMats.Add(AM2Road::MakeColorMaterial(this, FLinearColor(0.55f, 0.56f, 0.58f), 0.25f, 0.9f));      // trim / metal
		FxMats.Add(AM2Road::MakeColorMaterial(this, FLinearColor(0.7f, 0.8f, 0.85f), 0.05f, 0.f, 0.4f));   // glass
		FxMats.Add(AM2Road::MakeColorMaterial(this, FLinearColor(1.f, 0.45f, 0.08f), 0.5f, 0.f, 80.f));     // sparks
	}
	UWorld* W = GetWorld();
	const float S = FMath::Clamp(Strength / 12.f, 0.3f, 1.6f);
	const FVector N = Normal.IsNearlyZero() ? FVector::UpVector : Normal.GetSafeNormal();
	auto Throw = [&](int32 MatIdx, const FVector& SizeM, float Speed, float Life, bool bCollide)
	{
		FActorSpawnParameters P; P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
		AStaticMeshActor* A = W->SpawnActor<AStaticMeshActor>(At + FMath::VRand() * 25.f, FMath::VRand().Rotation(), P);
		if (!A) return;
		A->SetMobility(EComponentMobility::Movable);
		UStaticMeshComponent* M = A->GetStaticMeshComponent();
		M->SetStaticMesh(AM2Road::Cube());
		M->SetMaterial(0, FxMats[MatIdx]);
		M->SetCastShadow(bCollide);
		A->SetActorScale3D(SizeM * FMath::FRandRange(0.6f, 1.3f));
		M->SetCollisionObjectType(ECC_PhysicsBody);
		M->SetCollisionResponseToAllChannels(ECR_Ignore);
		if (bCollide) M->SetCollisionResponseToChannel(ECC_WorldStatic, ECR_Block);
		M->SetCollisionEnabled(bCollide ? ECollisionEnabled::QueryAndPhysics : ECollisionEnabled::PhysicsOnly);
		M->SetSimulatePhysics(true);
		M->SetMassOverrideInKg(NAME_None, 2.f, true);
		const FVector Dir = (N * 0.8f + FMath::VRand() * 0.9f + FVector(0, 0, 0.6f)).GetSafeNormal();
		M->SetPhysicsLinearVelocity(BaseV + Dir * Speed * FMath::FRandRange(0.4f, 1.f));
		M->SetPhysicsAngularVelocityInDegrees(FMath::VRand() * FMath::FRandRange(200.f, 900.f));
		A->SetLifeSpan(Life * FMath::FRandRange(0.7f, 1.2f));
	};
	const int32 Bits = FMath::RoundToInt(8 * S), Glass = FMath::RoundToInt(10 * S), Sparks = FMath::RoundToInt(22 * S);
	for (int32 i = 0; i < Bits; ++i) Throw(FMath::RandBool() ? 0 : 1, FVector(0.14f, 0.09f, 0.025f), 650.f * S, 9.f, true);
	for (int32 i = 0; i < Glass; ++i) Throw(2, FVector(0.035f, 0.03f, 0.008f), 500.f * S, 6.f, true);
	for (int32 i = 0; i < Sparks; ++i) Throw(3, FVector(0.012f, 0.012f, 0.05f), 1100.f * S, 0.45f, false);
}

void AM2Director::OnPlayerHit(UPrimitiveComponent* HitComp, AActor* OtherActor, UPrimitiveComponent* OtherComp, FVector NormalImpulse, const FHitResult& Hit)
{
	if (!OtherActor || State != EM2RaceState::Racing || GhostTimer > 0) return;
	if (HitCooldown.Contains(OtherActor)) return;
	const FVector PV = Player->GetMesh()->GetPhysicsLinearVelocity();
	const FVector N = Hit.ImpactNormal.GetSafeNormal();

	if (AM2Car* Car = Cast<AM2Car>(OtherActor))
	{
		HitCooldown.Add(OtherActor, 0.7f);
		const FVector CV = Car->bWreck ? Car->Box->GetPhysicsLinearVelocity() : FM2RoadData::Get().Forward(Car->S) * (Car->V * 100.0);
		const FVector Rel = (PV - CV) / 100.0;
		float Impact = FMath::Abs(FVector::DotProduct(Rel, N));
		Impact += 0.12f * FMath::Abs(FVector::DotProduct(Rel, FM2RoadData::Get().Forward(PlayerS))) * (FMath::Abs(N.Z) < 0.5f ? 0.3f : 0.f);
		const float Limit = (Car->Type == EM2CarType::DonkeyCart ? 0.8f : 1.f) * 7.5f;

		if (Car->bIsPolice && !Car->bWreck) AddOffence(TEXT("Hitting a police car"), 8000, FMath::Max(3, Stars));
		if (Impact > 2.8f * Limit && PlayerSpeed > 26.f)
		{
			Car->BecomeWreck(CrashDeltaV(Car, PV, CV) + FVector(0, 0, 120), Hit.ImpactPoint);
			HitSettle = 1.2f;
			CamShake = FMath::Max(CamShake, 1.f);
			CrashFX(Hit.ImpactPoint, N, (PV + CV) * 0.5f, Impact);
			Car->Dent(Hit.ImpactPoint, DentDir(Car, Hit.ImpactPoint), Impact);
			StartSlowMo(0.55f, 0.3f);
			TestHitTime = 0.f;
			if (Car->Type == EM2CarType::DonkeyCart) PlayAt(TEXT("bray"), Car->GetActorLocation());
			Totalled(Car);
			if (Stars == 0) AddOffence(TEXT("Reckless driving - crash"), 5000, 2);
		}
		else if (Impact > 0.55f * Limit)
		{
			Damage = FMath::Min(1.f, Damage + 0.06f + FMath::Min(0.12f, Impact * 0.008f));
			ApplyDamageToHandling();
			Combo = 0;
			Play2D(TEXT("crash"), FMath::Clamp(Impact / 20.f, 0.4f, 1.f));
			const float Side = Car->X > PlayerX ? 1.f : -1.f;
			const float Spin = Side * (PlayerS < Car->S ? 1.f : -1.f);   // shoved at the back -> the tail swings out
			// a real hit makes the other car a physics body: it carries its speed and takes the blow where it landed
			// any proper hit: both cars go physical, bits fly off, your car gets jolted round
			Car->BecomeWreck(CrashDeltaV(Car, PV, CV), Hit.ImpactPoint);
			HitSettle = 1.2f;
			CamShake = FMath::Max(CamShake, FMath::Clamp(Impact / 15.f, 0.5f, 1.f));
			CrashFX(Hit.ImpactPoint, N, (PV + CV) * 0.5f, Impact);
			Car->Dent(Hit.ImpactPoint, DentDir(Car, Hit.ImpactPoint), Impact);
			TestHitTime = 0.f;
			if (Impact > 1.6f * Limit && PlayerSpeed > 18.f) StartSlowMo(0.35f, 0.4f);
			{
				UPrimitiveComponent* PM = Player->GetMesh();
				const FVector Nh = FVector(N.X, N.Y, 0.f).GetSafeNormal();   // shove is level: a hit pushes, it doesn't launch
				PM->AddAngularImpulseInDegrees(FVector(0, 0, -Spin * FMath::Min(Impact, 25.f) * 3.f), NAME_None, true);
				PM->AddImpulse(-Nh * FMath::Min(Impact, 25.f) * 12.f, NAME_None, true);
			}
			if (Stars == 0 && !Car->bIsPolice) AddOffence(TEXT("Reckless driving"), 5000, 2);
			Message(TEXT("HIT!"), FLinearColor(1, 0.4f, 0.2f), 1.2f);
		}
		else
		{
			Combo = 0;
			if (Impact > 2.f) Play2D(TEXT("thud"), 0.5f);
			// a nudge still shows: the other car twitches, drifts off its line and brakes
			if (Impact > 1.f)
			{
				const float Side = Car->X > PlayerX ? 1.f : -1.f;
				Car->Knock(Side * Impact * 0.4f, Side * (PlayerS < Car->S ? 1.f : -1.f) * Impact * 5.f, Impact * 0.4f);
			}
		}
		return;
	}
	// guardrails and road furniture
	const float Impact = FMath::Abs(FVector::DotProduct(PV / 100.0, N));
	if (Impact > 6.f)
	{
		HitCooldown.Add(OtherActor, 0.5f);
		Damage = FMath::Min(1.f, Damage + FMath::Min(0.08f, Impact * 0.004f));
		Combo = 0;
		Play2D(TEXT("scrape"), FMath::Clamp(Impact / 15.f, 0.3f, 1.f));
	}
}

void AM2Director::UpdateScoring(float Dt)
{
	ComboTimer -= Dt;
	if (ComboTimer <= 0) Combo = 0;

	if (PlayerSpeed > 22.f && PlayerX > -13.6) Score += (PlayerSpeed - 20.f) * 1.5f * Dt;

	for (AM2Car* C : Cars)
	{
		if (!C || C->bWreck) continue;
		const int32 Side = C->S > PlayerS ? 1 : -1;
		if (C->PlayerSide == 1 && Side == -1 && TotalledTimer <= 0)
		{
			const float Gap = FMath::Abs(C->X - PlayerX) - C->Width() * 0.5f - PlayerHalfW;
			if (Gap < 1.1f && PlayerSpeed > 22.f && PlayerSpeed - C->V > 4.f)
			{
				Combo = FMath::Min(Combo + 1, 10);
				ComboTimer = 3.5f;
				const bool bInsane = Gap < 0.5f;
				const float Pts = (60.f + 3.f * PlayerSpeed) * Combo * (bInsane ? 1.5f : 1.f);
				Score += Pts;
				CloseCalls++;
				Nitro = FMath::Min(1.f, Nitro + 0.08f);
				Message(FString::Printf(TEXT("%s +%d  x%d"), bInsane ? TEXT("INSANE CLOSE CALL") : TEXT("CLOSE CALL"), FMath::RoundToInt(Pts), Combo), bInsane ? FLinearColor(1, 0.3f, 1) : FLinearColor(0.3f, 0.9f, 1), 1.6f);
				Play2D(TEXT("whoosh"), 0.8f, Rng.FRandRange(0.9f, 1.1f));
			}
		}
		C->PlayerSide = Side;
	}
}

void AM2Director::FinishRace()
{
	State = EM2RaceState::Finished;
	const double Km = FM2RoadData::SToKm(RouteEndS() - RouteStartS());
	const float Rf = FMath::Max(1.f, FMath::Sqrt((float)Km / 32.6f));
	auto R50 = [](float V) { return FMath::RoundToInt(V / 50.f) * 50; };
	const int32 Dist = R50(400.f * Km);
	const int32 Finish = R50(8000.f * Rf);
	const int32 ScoreR = R50(Score * 0.5f);
	const int32 CC = R50(350.f * CloseCalls);
	const int32 Clean = bCrashedThisRace ? 0 : R50(5000.f * Rf);
	Earned = Dist + Finish + ScoreR + CC + Clean;
	Wallet += Earned;
	SaveProfile();
	ResultLines.Reset();
	ResultLines.Add(FString::Printf(TEXT("Time  %d:%02d"), FMath::FloorToInt(RaceTime / 60), FMath::FloorToInt(FMath::Fmod(RaceTime, 60.f))));
	ResultLines.Add(FString::Printf(TEXT("Score  %d     Close calls  %d"), FMath::RoundToInt(Score), CloseCalls));
	ResultLines.Add(FString::Printf(TEXT("Distance (%.0f km)   Rs %d"), Km, Dist));
	ResultLines.Add(FString::Printf(TEXT("Finish bonus   Rs %d"), Finish));
	ResultLines.Add(FString::Printf(TEXT("Score bonus   Rs %d"), ScoreR));
	ResultLines.Add(FString::Printf(TEXT("Close calls   Rs %d"), CC));
	ResultLines.Add(bCrashedThisRace ? FString(TEXT("Clean ride   -  (you crashed)")) : FString::Printf(TEXT("Clean ride   Rs %d"), Clean));
	ResultLines.Add(FString::Printf(TEXT("Fines paid   Rs %d"), FinesThisRace));
	ResultLines.Add(FString::Printf(TEXT("EARNED   Rs %d      Wallet   Rs %d"), Earned, Wallet));
	Stars = 0;
	if (Chaser) { Chaser->SetSiren(false, 0); Chaser->SetBeacons(false); }
	Play2D(TEXT("beep"), 1.f, 1.3f);
}

// ------------------------------------------------------------------------------------------------
// Audio
// ------------------------------------------------------------------------------------------------

USoundBase* AM2Director::Snd(const TCHAR* Name)
{
	const FName Key(Name);
	if (TObjectPtr<USoundBase>* Found = Sounds.Find(Key)) return *Found;
	USoundBase* S = LoadObject<USoundBase>(nullptr, *FString::Printf(TEXT("/Game/M2/Audio/%s.%s"), Name, Name));
	Sounds.Add(Key, S);
	return S;
}

void AM2Director::Play2D(const TCHAR* Name, float Volume, float Pitch)
{
	if (USoundBase* S = Snd(Name)) UGameplayStatics::PlaySound2D(this, S, Volume, Pitch);
}

void AM2Director::PlayAt(const TCHAR* Name, const FVector& Where, float Volume, float Pitch)
{
	if (USoundBase* S = Snd(Name)) UGameplayStatics::PlaySoundAtLocation(this, S, Where, Volume, Pitch);
}

void AM2Director::UpdateAudio(float Dt)
{
	if (!EngineAudio || !Move) return;
	const float Max = FMath::Max(1000.f, Move->GetEngineMaxRotationSpeed());
	const float RpmN = FMath::Clamp(Move->GetEngineRotationSpeed() / Max, 0.f, 1.f);
	const float Thr = Move->GetThrottleInput();
	EngineAudio->SetPitchMultiplier(0.6f + RpmN * 1.7f);
	EngineAudio->SetVolumeMultiplier(0.35f + Thr * 0.35f + RpmN * 0.2f);
}

// ------------------------------------------------------------------------------------------------
// Profile
// ------------------------------------------------------------------------------------------------

void AM2Director::LoadProfile()
{
	FString Txt;
	if (FFileHelper::LoadFileToString(Txt, *(FPaths::ProjectSavedDir() / TEXT("M2Profile.txt"))))
		Wallet = FMath::Max(0, FCString::Atoi(*Txt));
}

void AM2Director::SaveProfile()
{
	FFileHelper::SaveStringToFile(FString::FromInt(Wallet), *(FPaths::ProjectSavedDir() / TEXT("M2Profile.txt")));
}
