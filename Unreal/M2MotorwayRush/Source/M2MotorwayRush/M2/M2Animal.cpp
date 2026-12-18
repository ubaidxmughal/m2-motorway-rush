// M-2 Motorway Rush - stray dogs that cross the motorway.
#include "M2Animal.h"
#include "M2Road.h"
#include "Components/BoxComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Kismet/GameplayStatics.h"
#include "GameFramework/Pawn.h"
#include "Sound/SoundBase.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Animation/AnimSequence.h"

static UStaticMeshComponent* Part(AActor* Owner, USceneComponent* Parent, UStaticMesh* Mesh, const FVector& LocM, const FVector& SizeM, UMaterialInterface* Mat, const FRotator& Rot = FRotator::ZeroRotator)
{
	UStaticMeshComponent* C = NewObject<UStaticMeshComponent>(Owner);
	C->SetStaticMesh(Mesh);
	C->SetMaterial(0, Mat);
	C->SetCollisionEnabled(ECollisionEnabled::NoCollision);
	C->SetupAttachment(Parent);
	C->RegisterComponent();
	C->SetRelativeLocation(LocM * 100.0);
	C->SetRelativeRotation(Rot);
	C->SetRelativeScale3D(SizeM);
	return C;
}

void AM2Animal::BuildQuadruped(AActor* Owner, USceneComponent* Parent, float s, const FLinearColor& Coat, bool bDonkey, TArray<TObjectPtr<USceneComponent>>& OutLegs)
{
	UMaterialInstanceDynamic* Fur = AM2Road::MakeColorMaterial(Owner, Coat, 0.95f);
	UMaterialInstanceDynamic* Dark = AM2Road::MakeColorMaterial(Owner, Coat * 0.45f, 0.9f);
	UMaterialInstanceDynamic* Nose = AM2Road::MakeColorMaterial(Owner, FLinearColor(0.02f, 0.02f, 0.02f), 0.4f);
	UStaticMesh* Cube = AM2Road::Cube();
	UStaticMesh* Sphere = AM2Road::Sphere();
	const float LegH = bDonkey ? 0.42f : 0.36f;

	Part(Owner, Parent, Cube, FVector(0, 0, LegH + 0.12f) * s, FVector(0.72f, 0.26f, 0.27f) * s, Fur);                 // body
	Part(Owner, Parent, Sphere, FVector(0.3f, 0, LegH + 0.12f) * s, FVector(0.3f, 0.27f, 0.28f) * s, Fur);             // chest
	if (bDonkey)
	{
		Part(Owner, Parent, Cube, FVector(0.45f, 0, LegH + 0.3f) * s, FVector(0.28f, 0.14f, 0.16f) * s, Fur, FRotator(40, 0, 0));      // neck
		Part(Owner, Parent, Cube, FVector(0.62f, 0, LegH + 0.38f) * s, FVector(0.3f, 0.13f, 0.14f) * s, Fur, FRotator(-25, 0, 0));    // long head
		Part(Owner, Parent, Cube, FVector(0.76f, 0, LegH + 0.31f) * s, FVector(0.08f, 0.12f, 0.1f) * s, Dark, FRotator(-25, 0, 0));   // muzzle
		for (float Y : { -0.045f, 0.045f })
			Part(Owner, Parent, Cube, FVector(0.53f, Y, LegH + 0.56f) * s, FVector(0.04f, 0.05f, 0.22f) * s, Dark, FRotator(-15, 0, Y > 0 ? 10 : -10));
		Part(Owner, Parent, Cube, FVector(0.3f, 0, LegH + 0.3f) * s, FVector(0.3f, 0.05f, 0.06f) * s, Dark);   // mane
	}
	else
	{
		Part(Owner, Parent, Sphere, FVector(0.46f, 0, LegH + 0.3f) * s, FVector(0.2f, 0.18f, 0.19f) * s, Fur);             // head
		Part(Owner, Parent, Cube, FVector(0.58f, 0, LegH + 0.26f) * s, FVector(0.14f, 0.09f, 0.08f) * s, Fur);             // snout
		Part(Owner, Parent, Sphere, FVector(0.655f, 0, LegH + 0.27f) * s, FVector(0.04f) * s, Nose);
		for (float Y : { -0.055f, 0.055f })
			Part(Owner, Parent, Cube, FVector(0.43f, Y, LegH + 0.41f) * s, FVector(0.04f, 0.05f, 0.09f) * s, Dark, FRotator(-10, 0, Y > 0 ? 15 : -15));
	}
	Part(Owner, Parent, Cube, FVector(-0.45f, 0, LegH + 0.2f) * s, FVector(0.26f, 0.04f, 0.04f) * s, bDonkey ? Dark : Fur, FRotator(bDonkey ? -60.f : 35.f, 0, 0));   // tail

	OutLegs.Reset();
	const FVector Hips[4] = { {0.27f, -0.08f, LegH}, {0.27f, 0.08f, LegH}, {-0.27f, -0.08f, LegH}, {-0.27f, 0.08f, LegH} };
	for (int32 i = 0; i < 4; ++i)
	{
		USceneComponent* Pivot = NewObject<USceneComponent>(Owner);
		Pivot->SetupAttachment(Parent);
		Pivot->RegisterComponent();
		Pivot->SetRelativeLocation(Hips[i] * s * 100.0);
		Part(Owner, Pivot, Cube, FVector(0, 0, -LegH * 0.5f) * s, FVector(0.065f, 0.065f, LegH) * s, i < 2 ? Fur : Fur);
		Part(Owner, Pivot, Cube, FVector(0.01f, 0, -LegH + 0.02f) * s, FVector(0.08f, 0.07f, 0.04f) * s, Dark);           // paw / hoof
		OutLegs.Add(Pivot);
	}
}

AM2Animal::AM2Animal()
{
	PrimaryActorTick.bCanEverTick = true;
	Box = CreateDefaultSubobject<UBoxComponent>(TEXT("Box"));
	Box->SetBoxExtent(FVector(45, 18, 30));
	Box->SetCollisionProfileName(TEXT("OverlapAllDynamic"));
	Box->SetGenerateOverlapEvents(true);
	RootComponent = Box;
	Visual = CreateDefaultSubobject<USceneComponent>(TEXT("Visual"));
	Visual->SetupAttachment(Box);
	Visual->SetRelativeLocation(FVector(-5, 0, -30));
}

void AM2Animal::Setup(int32 Seed, double InS, bool bFromLeft)
{
	FRandomStream Rng(Seed);
	const FLinearColor Coats[] = { {0.55f,0.38f,0.2f}, {0.75f,0.6f,0.38f}, {0.08f,0.07f,0.06f}, {0.8f,0.78f,0.72f}, {0.4f,0.3f,0.22f} };
	if (USkeletalMesh* DogMesh = M2Load<USkeletalMesh>(TEXT("/Game/M2/Models/dog/Object_7.Object_7")))
	{
		Skel = NewObject<USkeletalMeshComponent>(this);
		Skel->SetSkeletalMesh(DogMesh);
		Skel->SetCollisionEnabled(ECollisionEnabled::NoCollision);
		Skel->SetupAttachment(Visual);
		Skel->RegisterComponent();
		Skel->SetAnimationMode(EAnimationMode::AnimationSingleNode);
		const FBoxSphereBounds B = DogMesh->GetBounds();
		AM2Road::FitToLength(Skel, B.GetBox(), Rng.FRandRange(0.85f, 1.05f));
		// tint the coat so every stray looks different
		for (int32 i = 0; i < Skel->GetNumMaterials(); ++i)
			if (UMaterialInstanceDynamic* D = Skel->CreateDynamicMaterialInstance(i))
				for (const TCHAR* P : { TEXT("Color"), TEXT("BaseColor"), TEXT("Base Color"), TEXT("Tint") })
					D->SetVectorParameterValue(P, Coats[Rng.RandRange(0, 4)]);
		PlayAnim(TEXT("dogidle"), 1.f);
	}
	else
	{
		BuildQuadruped(this, Visual, 1.f, Coats[Rng.RandRange(0, 4)], false, Legs);
	}
	S = InS;
	Dir = bFromLeft ? 1 : -1;
	X = bFromLeft ? -21.0 : 21.0;
	XTarget = -X;
	Speed = Rng.FRandRange(3.6f, 5.2f);
	TriggerDistance = Rng.FRandRange(70.f, 120.f);
	FreezeAt = Rng.FRand() < 0.45f ? Rng.FRandRange(-14.f, -4.f) : 999.f;   // stops in our lanes
	bTurnBack = Rng.FRand() < 0.2f;
	PlaceOnRoad(90.f * Dir);
}

void AM2Animal::PlaceOnRoad(float FacingYawOffset)
{
	const FM2RoadData& R = FM2RoadData::Get();
	FRotator Rot = FRotationMatrix::MakeFromX(R.Forward(S)).Rotator();
	Rot.Yaw += FacingYawOffset;
	const double Z = FMath::Abs(X) > 18.5 ? -FMath::Min(90.0, (FMath::Abs(X) - 18.5) / 13.5 * 90.0) : 0.0;
	SetActorLocationAndRotation(R.Point(S, X, Z + 30), Rot);
}

void AM2Animal::PlayAnim(const TCHAR* Name, float Rate)
{
	if (!Skel) return;
	UAnimSequence* A = M2Load<UAnimSequence>(*FString::Printf(TEXT("/Game/M2/Models/dog/%s.%s"), Name, Name));
	if (!A) return;
	if (A != CurrentAnim)
	{
		CurrentAnim = A;
		Skel->PlayAnimation(A, FCString::Strcmp(Name, TEXT("dogdead")) != 0);
	}
	Skel->SetPlayRate(Rate);
}

void AM2Animal::Bark(float Volume)
{
	if (USoundBase* Snd = M2Load<USoundBase>(TEXT("/Game/M2/Audio/bark.bark")))
		UGameplayStatics::PlaySoundAtLocation(this, Snd, GetActorLocation(), Volume, FMath::FRandRange(0.9f, 1.15f));
	BarkCooldown = FMath::FRandRange(1.2f, 3.0f);
}

void AM2Animal::Hit(const FVector& CarVelocity)
{
	if (State == EM2DogState::Flying || State == EM2DogState::Limping) return;
	bWasHit = true;
	State = EM2DogState::Flying;
	Timer = 0;
	if (USoundBase* Snd = M2Load<USoundBase>(TEXT("/Game/M2/Audio/yelp.yelp")))
		UGameplayStatics::PlaySoundAtLocation(this, Snd, GetActorLocation(), 1.f);
	// thrown forward and up, tumbling; ignores the car so it never stops a vehicle dead
	Box->SetCollisionProfileName(TEXT("PhysicsActor"));
	Box->SetCollisionResponseToChannel(ECC_Vehicle, ECR_Ignore);
	Box->SetCollisionResponseToChannel(ECC_Pawn, ECR_Ignore);
	Box->SetSimulatePhysics(true);
	Box->SetMassOverrideInKg(NAME_None, 22.f, true);
	const FVector Throw = CarVelocity * 0.55f + FVector(0, 0, 450 + CarVelocity.Size() * 0.12f);
	Box->SetPhysicsLinearVelocity(Throw);
	Box->SetPhysicsAngularVelocityInDegrees(FVector(FMath::FRandRange(-500.f, 500.f), FMath::FRandRange(-500.f, 500.f), FMath::FRandRange(-300.f, 300.f)));
}

void AM2Animal::Tick(float DeltaSeconds)
{
	Super::Tick(DeltaSeconds);
	Clock += DeltaSeconds;
	Timer += DeltaSeconds;
	BarkCooldown -= DeltaSeconds;
	const FM2RoadData& R = FM2RoadData::Get();
	APawn* Player = UGameplayStatics::GetPlayerPawn(this, 0);
	double PS = 0, PX = 0;
	if (Player) R.Project(Player->GetActorLocation(), PS, PX, S);
	const double Ahead = (S - PS) / 100.0;   // metres in front of the player

	float Gait = 0.f;   // leg swing speed
	switch (State)
	{
	case EM2DogState::Waiting:
		Gait = 0.f;
		if (Ahead < TriggerDistance && Ahead > 10) { State = EM2DogState::Crossing; Bark(0.9f); }
		PlaceOnRoad(90.f * Dir);
		break;
	case EM2DogState::Crossing:
	{
		Gait = Speed;
		X += Dir * Speed * DeltaSeconds;
		if (FreezeAt < 900 && ((Dir > 0 && X > FreezeAt) || (Dir < 0 && X < -FreezeAt)))
		{
			FreezeAt = 999;
			State = EM2DogState::Frozen;
			Timer = 0;
		}
		if ((Dir > 0 && X >= XTarget) || (Dir < 0 && X <= XTarget)) State = EM2DogState::Leaving;
		if (BarkCooldown <= 0 && FMath::Abs(Ahead) < 70) Bark(0.8f);
		PlaceOnRoad(90.f * Dir);
		break;
	}
	case EM2DogState::Frozen:
		Gait = 0.f;
		// a scared dog stops, looks at the headlights, then bolts (sometimes back the way it came)
		Visual->SetRelativeRotation(FRotator(0, FMath::Sin(Clock * 6.f) * 20.f, 0));
		if (BarkCooldown <= 0) Bark(1.f);
		if (Timer > 1.1f)
		{
			Visual->SetRelativeRotation(FRotator::ZeroRotator);
			if (bTurnBack) { Dir = -Dir; XTarget = -XTarget; bTurnBack = false; }
			Speed *= 1.35f;
			State = EM2DogState::Crossing;
		}
		PlaceOnRoad(90.f * Dir);
		break;
	case EM2DogState::Leaving:
		Gait = 2.f;
		X += Dir * 2.0f * DeltaSeconds;
		PlaceOnRoad(90.f * Dir);
		if (FMath::Abs(X) > 45) State = EM2DogState::Done;
		break;
	case EM2DogState::Flying:
		Gait = 0.f;
		if (Timer > 2.2f && Box->GetPhysicsLinearVelocity().Size() < 150.f)
		{
			// gets up, shakes it off and limps to the nearest side
			Box->SetSimulatePhysics(false);
			Box->SetCollisionProfileName(TEXT("OverlapAllDynamic"));
			R.Project(GetActorLocation(), S, X, S);
			Dir = X < 0 ? -1 : 1;
			State = EM2DogState::Limping;
			Timer = 0;
			Bark(0.6f);
		}
		break;
	case EM2DogState::Limping:
		Gait = 1.5f;
		X += Dir * 1.5f * DeltaSeconds;
		PlaceOnRoad(90.f * Dir);
		if (FMath::Abs(X) > 40) State = EM2DogState::Done;
		break;
	default:
		break;
	}

	// animated model: pick the clip for the state
	if (Skel)
	{
		switch (State)
		{
		case EM2DogState::Waiting: PlayAnim(TEXT("dogidle"), 1.f); break;
		case EM2DogState::Frozen: PlayAnim(TEXT("dogbark"), 1.f); break;
		case EM2DogState::Flying: PlayAnim(TEXT("dogdead"), 1.f); break;
		case EM2DogState::Limping: PlayAnim(TEXT("dogwalk"), 0.6f); break;
		default: PlayAnim(TEXT("dogwalk"), FMath::Max(0.8f, Gait / 1.8f)); break;
		}
	}
	// legs: trot cycle
	if (Legs.Num() == 4)
	{
		const float Ph = Clock * (4.f + Gait * 2.2f);
		for (int32 i = 0; i < 4; ++i)
		{
			float Sw = Gait > 0.1f ? FMath::Sin(Ph + ((i == 0 || i == 3) ? 0.f : PI)) * FMath::Min(40.f, 12.f + Gait * 6.f) : 0.f;
			if (State == EM2DogState::Limping && i == 1) Sw = -45.f;   // holds up a sore paw
			Legs[i]->SetRelativeRotation(FRotator(Sw, 0, 0));
		}
	}
}
