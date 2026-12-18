// M-2 Motorway Rush - game mode: spawns the motorway, the director and the player's car.
#include "M2GameMode.h"
#include "M2Road.h"
#include "M2Director.h"
#include "M2HUD.h"
#include "UObject/ConstructorHelpers.h"
#include "EngineUtils.h"
#include "Engine/DirectionalLight.h"
#include "Components/DirectionalLightComponent.h"
#include "Engine/SkyLight.h"
#include "Components/SkyLightComponent.h"
#include "Engine/ExponentialHeightFog.h"
#include "Components/ExponentialHeightFogComponent.h"
#include "Components/SkyAtmosphereComponent.h"

AM2GameMode::AM2GameMode()
{
	static ConstructorHelpers::FClassFinder<APawn> PawnBP(TEXT("/Game/VehicleTemplate/Blueprints/SportsCar/BP_SportsCar_Pawn"));
	if (PawnBP.Succeeded()) DefaultPawnClass = PawnBP.Class;
	static ConstructorHelpers::FClassFinder<APlayerController> PCBP(TEXT("/Game/VehicleTemplate/Blueprints/BP_VehicleAdvPlayerController"));
	if (PCBP.Succeeded()) PlayerControllerClass = PCBP.Class;
	HUDClass = AM2HUD::StaticClass();
}

APawn* AM2GameMode::SpawnDefaultPawnFor_Implementation(AController* NewPlayer, AActor* StartSpot)
{
	// start on the motorway just past the Ravi toll plaza, middle lane
	const FTransform T = FM2RoadData::Get().Transform(FM2RoadData::KmToS(0.7), -8.1, 80);
	return SpawnDefaultPawnAtTransform(NewPlayer, T);
}

void AM2GameMode::StartPlay()
{
	SpawnEnvironmentIfMissing();
	FActorSpawnParameters P;
	P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
	if (!TActorIterator<AM2Road>(GetWorld())) GetWorld()->SpawnActor<AM2Road>(AM2Road::StaticClass(), FTransform::Identity, P);
	if (!TActorIterator<AM2Director>(GetWorld())) GetWorld()->SpawnActor<AM2Director>(AM2Director::StaticClass(), FTransform::Identity, P);
	Super::StartPlay();
}

void AM2GameMode::SpawnEnvironmentIfMissing()
{
	UWorld* W = GetWorld();
	if (TActorIterator<ADirectionalLight>(W)) return;
	FActorSpawnParameters P;
	P.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;

	ADirectionalLight* Sun = W->SpawnActor<ADirectionalLight>(ADirectionalLight::StaticClass(), FTransform(FRotator(-38, 110, 0)), P);
	if (Sun)
	{
		UDirectionalLightComponent* L = Cast<UDirectionalLightComponent>(Sun->GetLightComponent());
		L->SetMobility(EComponentMobility::Movable);
		L->SetAtmosphereSunLight(true);
		L->SetIntensity(9.f);
		L->SetDynamicShadowDistanceMovableLight(25000.f);
	}
	W->SpawnActor<ASkyAtmosphere>(ASkyAtmosphere::StaticClass(), FTransform::Identity, P);
	if (ASkyLight* Sky = W->SpawnActor<ASkyLight>(ASkyLight::StaticClass(), FTransform::Identity, P))
	{
		USkyLightComponent* SL = Sky->GetLightComponent();
		SL->SetMobility(EComponentMobility::Movable);
		SL->bRealTimeCapture = true;
		SL->RecaptureSky();
	}
	if (AExponentialHeightFog* Fog = W->SpawnActor<AExponentialHeightFog>(AExponentialHeightFog::StaticClass(), FTransform::Identity, P))
	{
		// Punjab haze
		Fog->GetComponent()->SetFogDensity(0.012f);
		Fog->GetComponent()->SetFogHeightFalloff(0.08f);
	}
}
